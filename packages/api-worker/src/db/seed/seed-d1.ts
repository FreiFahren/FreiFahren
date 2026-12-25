import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { D1Database } from '@cloudflare/workers-types'
import { getCity } from '@freifahren/cities'
import { getPlatformProxy } from 'wrangler'
import { z } from 'zod'

import { parseConfigArg } from '../cli-args'
import { createD1Db } from '../index'
import { applyMigrations } from '../migrate'
import { toSqlLiteral } from '../sql-literal'

import { parseCityArg } from './city-arg'
import { REFERENCE_TABLE_NAMES, dumpReferenceTables } from './dump-reference-tables'
import { referenceSeedQuery, referenceImportSql, seedInputFingerprint } from './reference-import'
import { retiredIdsFor } from './retired-ids'

// Seeds a city's D1 database. The reference tables are built by running the shared seedBaseData
// Pipeline directly against a D1 binding (the local Miniflare D1, obtained via getPlatformProxy) —
// The exact same code path the Vitest suite seeds with, so tests and production build identical
// Data on the same engine. No libsql intermediate.
//
//   Local:  bun run seed --city <slug>            → seeds the local wrangler D1 in .wrangler/state
//   Remote: bun run seed --city <slug> --remote   → also copies the reference tables to prod D1
//
// Note: getPlatformProxy (and the whole Miniflare/workerd toolchain) only runs under Node, and the
// Seed imports the @freifahren/cities alias, so this entry runs under tsx rather than bun (see package.json).

// User data and operational state are never copied from the local seed database.
const NON_REFERENCE_TABLES = [
    'reports',
    'report_moderation',
    'report_moderation_events',
    'report_quarantines',
    'reference_seed',
    'push_subscriptions',
] as const

// A new table is a decision — reference data to seed, or user data to leave alone — so an unlisted one
// Fails here instead of being silently left out of every seeded database.
const assertEveryTableIsAccountedFor = async (d1: D1Database): Promise<void> => {
    const { results } = await d1
        .prepare(
            `SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`
        )
        .all<{ name: string }>()

    const accounted = new Set<string>([...REFERENCE_TABLE_NAMES, ...NON_REFERENCE_TABLES])
    const unaccounted = results.map(({ name }) => name).filter((name) => !accounted.has(name))
    if (unaccounted.length > 0) {
        throw new Error(
            `Tables missing from the seed: ${unaccounted.join(', ')} — add each to REFERENCE_TABLES (seeded, parents first) or NON_REFERENCE_TABLES (left alone)`
        )
    }
}

const remoteSeedState = z.tuple([
    z.object({
        results: z.tuple([
            z.object({
                reference_schema: z.string().min(1),
                previous: z.string().nullable(),
                previous_inputs: z.string().nullable(),
            }),
        ]),
    }),
])

const readRemoteSeed = (city: string, binding: string, configPath?: string) => {
    applyMigrations({ binding, remote: true, configPath })
    const args = ['wrangler', 'd1', 'execute', binding, '--remote']
    if (configPath !== undefined) args.push('--config', configPath)

    const output = execFileSync('npx', [...args, '--json', '--command', referenceSeedQuery(city)], { encoding: 'utf8' })
    const state = remoteSeedState.parse(JSON.parse(output))[0].results[0]
    const inputs = seedInputFingerprint(process.env.SEED_INPUT_FINGERPRINT, state.reference_schema)
    return { args, state, inputs }
}

const importRemoteSeed = (city: string, dump: string, remote: ReturnType<typeof readRemoteSeed>, force: boolean) => {
    const { args, state, inputs } = remote
    const sql = referenceImportSql({ city, dump, state, inputs, force })
    if (sql === null) {
        if (inputs !== null && inputs !== state.previous_inputs) {
            // Only attest to the output we actually compared, even if another seed ran meanwhile.
            const update = `UPDATE reference_seed SET input_fingerprint = ${toSqlLiteral(inputs)} WHERE city = ${toSqlLiteral(city)} AND fingerprint = ${toSqlLiteral(state.previous)}`
            execFileSync('npx', [...args, '--command', update], { stdio: 'inherit' })
        }
        return false
    }

    const dir = mkdtempSync(join(tmpdir(), 'freifahren-seed-'))
    try {
        const file = join(dir, 'seed.sql')
        writeFileSync(file, sql)
        execFileSync('npx', [...args, `--file=${file}`], { stdio: 'inherit' })
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
    return true
}

const parsePersistToArg = (argv: string[] = process.argv): string | undefined => {
    const flag = argv.indexOf('--persist-to')
    if (flag === -1) return undefined

    const path = argv[flag + 1]
    if (!path) throw new Error('--persist-to requires a directory path')
    return path
}

const seedD1 = async () => {
    const city = parseCityArg()
    const remote = process.argv.includes('--remote')
    const force = process.argv.includes('--force')
    const persistTo = parsePersistToArg()
    const configPath = parseConfigArg()
    process.env.SEED_CITY = city

    const binding = getCity(city)!.dbBinding

    const { logger } = await import('../../common/logger')
    const target = remote ? readRemoteSeed(city, binding, configPath) : undefined
    if (!force && target && target.inputs !== null && target.inputs === target.state.previous_inputs) {
        logger.info({ city, binding }, 'Reference seed inputs unchanged, skipping build and import')
        return
    }

    // Import after SEED_CITY is set: ./seed and ./snapshots read the registry-backed config at
    // Import time, and the fs loader resolves the city-namespaced snapshot path from it.
    const { seedBaseData, setSnapshotLoader } = await import('./seed')
    const { fsSnapshotLoader } = await import('./snapshots')
    setSnapshotLoader(fsSnapshotLoader)

    logger.info({ city, binding, target: remote ? 'remote' : 'local', configPath }, 'Seeding D1...')

    // Build the reference tables on the local Miniflare D1 via the shared pipeline.
    applyMigrations({ binding, remote: false, persistTo, configPath })
    const { env, dispose } = await getPlatformProxy<Record<string, D1Database>>({
        ...(configPath !== undefined ? { configPath } : {}),
        ...(persistTo !== undefined ? { persist: { path: join(persistTo, 'v3') } } : {}),
    })
    try {
        const d1 = env[binding]
        await assertEveryTableIsAccountedFor(d1)
        await seedBaseData(createD1Db(d1))

        if (!remote && process.env.PREVIEW_DUMP !== undefined) {
            writeFileSync(process.env.PREVIEW_DUMP, await dumpReferenceTables(d1, retiredIdsFor(city), true))
        }
        if (target) {
            const dump = await dumpReferenceTables(d1, retiredIdsFor(city))
            const imported = importRemoteSeed(city, dump, target, force)
            logger.info(
                { city, binding },
                imported ? 'Imported reference seed' : 'Reference seed unchanged, skipping import'
            )
        }
    } finally {
        await dispose()
    }

    logger.info({ city, binding, target: remote ? 'remote' : 'local' }, 'D1 seed complete')
}

seedD1()
    .then(() => {
        process.exit(0)
    })
    .catch((error) => {
        console.error('D1 seed failed', error)
        process.exit(1)
    })
