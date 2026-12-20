import type { D1Database } from '@cloudflare/workers-types'

import { previewInserts } from '../preview-inserts'
import { toSqlLiteral } from '../sql-literal'

import { NO_RETIRED_IDS, REPORT_ID_COLUMNS, RETIRED_ID_KINDS, type RetiredIdKind, type RetiredIds } from './retired-ids'

interface ReferenceTableSpec {
    /** Natural key an existing remote row is matched on. */
    conflictTarget: readonly string[]
    /** Integer column set negative before the load, so rows no subsequent upsert touched can be swept. */
    sweepMarkerColumn?: string
}

/*
 * How each reference table is reconciled with the freshly built local copy.
 * Parents before children for FK order.
 *
 * Matching on the natural key rather than appending is what makes the load converge: the previous
 * `INSERT OR IGNORE ... VALUES (id, ...)` discarded any row whose id was already taken remotely,
 * which left prod serving 21 MetroBus lines with no geometry.
 *
 * `sweepMarkerColumn` marks a table prunable. Only the derived tables are swept — `reports`
 * references `stations` and `lines` with ON DELETE no action, so sweeping those would fail the load
 * or orphan user data. They are pruned after the sweep instead, see `pruneUnservedRows`.
 */
export const REFERENCE_TABLES: Record<string, ReferenceTableSpec> = {
    stations: { conflictTarget: ['id'] },
    lines: { conflictTarget: ['id'] },
    line_stations: { conflictTarget: ['line_id', 'station_id'], sweepMarkerColumn: 'order' },
    segments: {
        conflictTarget: ['line_id', 'from_station_id', 'to_station_id'],
        sweepMarkerColumn: 'position',
    },
}

export const REFERENCE_TABLE_NAMES = Object.keys(REFERENCE_TABLES)

// `order` and `position` are SQL keywords, and column names reach this from the live schema.
const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`

const moveReportsOffRetiredIds = (retired: RetiredIds, ids: Record<RetiredIdKind, Set<string>>): string[] =>
    RETIRED_ID_KINDS.flatMap((kind) => {
        const entries = Object.entries(retired[kind])
        for (const [from, to] of entries) {
            if (ids[kind].has(from))
                throw new Error(`Retired ${kind} id ${from} is back in the dataset, drop it from RETIRED_IDS`)
            if (!ids[kind].has(to))
                throw new Error(`Retired ${kind} id ${from} maps to ${to}, which is not in the dataset`)
        }
        if (entries.length === 0) return []

        // Station and direction updates must see the original line variant.
        const cases = entries
            .map(([from, to]) => {
                const byLine = kind === 'stations' ? retired.stationsByLine?.[from] : undefined
                const variants = Object.entries(byLine ?? {}).map(([line, target]) => {
                    if (!ids.stations.has(target))
                        throw new Error(`Missing replacement ${target} for ${from} on ${line}`)
                    return `WHEN ${toSqlLiteral(line)} THEN ${toSqlLiteral(target)}`
                })
                const fallback = toSqlLiteral(to)
                const replacement =
                    variants.length > 0 ? `CASE line_id ${variants.join(' ')} ELSE ${fallback} END` : fallback
                return `WHEN ${toSqlLiteral(from)} THEN ${replacement}`
            })
            .join(' ')
        const froms = entries.map(([from]) => toSqlLiteral(from)).join(', ')
        return REPORT_ID_COLUMNS[kind].map((column) => {
            return `UPDATE reports SET ${column} = CASE ${column} ${cases} END WHERE ${column} IN (${froms});`
        })
    })

/*
 * Every station and line in a fresh build sits on some line (the seed prunes the rest), so after
 * the sweep a row with no line_stations is one the dataset dropped. It goes unless a report still
 * points at it. NOT IN needs the NULLs filtered out, or it matches nothing.
 */
const pruneUnservedRows = (): string[] => [
    'DELETE FROM stations WHERE id NOT IN (SELECT station_id FROM line_stations) ' +
        'AND id NOT IN (SELECT station_id FROM reports) ' +
        'AND id NOT IN (SELECT direction_id FROM reports WHERE direction_id IS NOT NULL);',
    'DELETE FROM lines WHERE id NOT IN (SELECT line_id FROM line_stations) ' +
        'AND id NOT IN (SELECT line_id FROM reports WHERE line_id IS NOT NULL);',
]

/*
 * Dump the reference tables as upserts on their natural key, so a remote load converges on the
 * freshly built copy instead of only ever adding rows.
 *
 * Sweeping is mark-then-delete rather than a NOT IN over thousands of tuples: set the marker
 * column negative, let each upsert write the real value back, then drop whatever is still
 * negative. The marker is a constant so an interrupted load can simply be retried.
 */
export const dumpReferenceTables = async (
    d1: D1Database,
    retired: RetiredIds = NO_RETIRED_IDS,
    batch = false
): Promise<string> => {
    const statements: string[] = []
    const ids: Record<RetiredIdKind, Set<string>> = { stations: new Set(), lines: new Set() }

    for (const table of REFERENCE_TABLE_NAMES) {
        const spec = REFERENCE_TABLES[table]
        // Hash the rows in natural-key order so insertion order cannot trigger an import.
        const order = spec.conflictTarget.map(quoteIdent).join(', ')
        const { results } = await d1.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all<Record<string, unknown>>()
        const marker = spec.sweepMarkerColumn !== undefined ? quoteIdent(spec.sweepMarkerColumn) : null
        if (table === 'stations' || table === 'lines') ids[table] = new Set(results.map((row) => String(row.id)))

        if (marker !== null) statements.push(`UPDATE ${table} SET ${marker} = -1;`)

        if (results.length > 0) {
            const columns = Object.keys(results[0])
            const updated = columns.filter((column) => !spec.conflictTarget.includes(column))
            const resolution =
                updated.length > 0
                    ? `DO UPDATE SET ${updated.map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`).join(', ')}`
                    : 'DO NOTHING'
            const prefix = `INSERT INTO ${table} (${columns.map(quoteIdent).join(', ')}) VALUES `
            const suffix = ` ON CONFLICT (${order}) ${resolution};`
            const tuples = results.map(
                (row) => '(' + columns.map((column) => toSqlLiteral(row[column])).join(', ') + ')'
            )
            // The production fingerprint includes the exact dump text.
            statements.push(
                ...(batch ? previewInserts(prefix, tuples, suffix) : tuples.map((tuple) => prefix + tuple + suffix))
            )
        }

        if (marker !== null) statements.push(`DELETE FROM ${table} WHERE ${marker} < 0;`)
    }

    statements.push(...moveReportsOffRetiredIds(retired, ids))
    if (retired.pruneUnserved === true) statements.push(...pruneUnservedRows())

    return `${statements.join('\n')}\n`
}
