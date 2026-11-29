import { createHash } from 'node:crypto'

import { toSqlLiteral } from '../sql-literal'

import { REFERENCE_TABLE_NAMES } from './dump-reference-tables'

export const referenceSeedQuery = (city: string) => {
    const tables = REFERENCE_TABLE_NAMES.map(toSqlLiteral).join(', ')
    // Restrict the schema version to transit tables, indexes and triggers. A reports-only
    // migration should never interrupt map reads by forcing a transit import.
    return `SELECT schema.reference_schema, s.fingerprint AS previous, s.input_fingerprint AS previous_inputs
        FROM (SELECT group_concat(sql, char(10)) AS reference_schema FROM (
            SELECT sql FROM sqlite_schema WHERE tbl_name IN (${tables}) AND sql IS NOT NULL ORDER BY type, name
        )) AS schema
        LEFT JOIN reference_seed s ON s.city = ${toSqlLiteral(city)}`
}

export interface ReferenceSeedState {
    reference_schema: string
    previous: string | null
    previous_inputs: string | null
}

// A change made directly to the city's transit schema must also invalidate the build skip.
export const seedInputFingerprint = (shared: string | undefined, schema: string): string | null => {
    if (shared === undefined || shared === '') return null
    return createHash('sha256').update(shared).update('\0').update(schema).digest('hex')
}

export const referenceImportSql = ({
    city,
    dump,
    state,
    inputs,
    force,
}: {
    city: string
    dump: string
    state: ReferenceSeedState
    inputs: string | null
    force: boolean
}): string | null => {
    const fingerprint = createHash('sha256').update(state.reference_schema).update('\0').update(dump).digest('hex')
    if (!force && fingerprint === state.previous) return null

    // D1 rolls back a failed file import, including its final fingerprint update.
    const receipt = `INSERT OR REPLACE INTO reference_seed (city, fingerprint, input_fingerprint) VALUES (${toSqlLiteral(city)}, '${fingerprint}', ${toSqlLiteral(inputs)});`
    return dump + receipt + '\n'
}
