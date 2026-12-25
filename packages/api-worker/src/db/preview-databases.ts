import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CITY_DATABASES } from '@freifahren/cities'
import { experimental_readRawConfig } from 'wrangler'

import { logger } from '../common/logger'
import { generateVapidKeys } from '../modules/notifications/vapid'

import { inGroups, listDatabases, requestD1 } from './preview-d1'
import { USERS_DATABASE } from './users'

//   Provision:  bun run preview:databases --pr 123 --out wrangler.preview.json
//   Destroy:    bun run preview:databases --pr 123 --destroy
//
// The config is generated rather than committed because `database_id` cannot be set from the wrangler
// CLI, and a per-PR database's id only exists once the database does.

const PACKAGE_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')

// Scopes preview CORS to our own account (see PREVIEW_WORKERS_SUBDOMAIN in src/app-env.ts).
const WORKERS_SUBDOMAIN = 'freifahren'

type D1ListEntry = { uuid: string; name: string }

const parseFlag = (name: string, argv: string[] = process.argv): string | undefined => {
    const flag = argv.indexOf(`--${name}`)
    if (flag === -1) return undefined

    const value = argv[flag + 1]
    if (!value) {
        throw new Error(`--${name} requires a value`)
    }
    return value
}

const previewSuffix = (pr: string) => `-pr-${pr}`

const previewDatabaseName = (dbName: string, pr: string) => `${dbName}${previewSuffix(pr)}`

// Matched by PR suffix rather than derived from the registry, so a database created under a name that
// A later revision renamed or removed is still torn down. Listing first also keeps this idempotent
// Without parsing wrangler's error output. Returns the ids removed.
const destroy = async (pr: string, inventory: D1ListEntry[]) => {
    const deleted = new Set<string>()
    await inGroups(
        inventory.filter(({ name }) => name.startsWith('api-worker-db-') && name.endsWith(previewSuffix(pr))),
        async ({ name, uuid }) => {
            logger.info({ database: name }, 'Deleting preview database...')
            await requestD1('/' + uuid, 'DELETE')
            deleted.add(uuid)
        }
    )
    if (deleted.size === 0) {
        logger.info({ pr }, 'No preview databases to delete')
    }
    return deleted
}

const provision = async (pr: string, out: string) => {
    const databases = [
        ...Object.values(CITY_DATABASES).map((database) => ({ ...database, migrationsDir: 'drizzle' })),
        USERS_DATABASE,
    ]
    const wanted = databases.map(({ dbName, dbBinding, migrationsDir }) => ({
        binding: dbBinding,
        name: previewDatabaseName(dbName, pr),
        migrationsDir,
    }))
    const inventory = await listDatabases()
    const receiptPath = resolve(PACKAGE_ROOT, '.preview-databases.json')
    const receipt: Record<string, string> = existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath, 'utf8')) : {}
    // CI restores only receipts for these initialization inputs, saved after the full report import.
    // UUIDs catch deleted or replaced databases, including a PR reopened after cleanup.
    const reusable =
        wanted.length > 0 &&
        wanted.every(({ name }) => inventory.some((db) => db.name === name && db.uuid === receipt[name]))
    let existing = inventory
    let deleted = new Set<string>()
    if (!reusable) {
        deleted = await destroy(pr, inventory)
        existing = []
        await inGroups(wanted, async ({ name }) => {
            const db = await requestD1<D1ListEntry>('', 'POST', { name, jurisdiction: 'eu' })
            if (db.name !== name || !db.uuid) throw new Error(`Invalid database response for ${name}`)
            existing.push(db)
        })
    }

    const d1Databases = wanted.map(({ binding, name, migrationsDir }) => {
        const database = existing.find((candidate) => candidate.name === name)
        if (!database) {
            throw new Error(`Preview database ${name} is missing after creation`)
        }
        // A list that hasn't caught up with the delete above would resolve the name to the database
        // Just removed, which the Worker would bind and then fail every query against.
        if (deleted.has(database.uuid)) {
            throw new Error(`Preview database ${name} still resolves to deleted database ${database.uuid}`)
        }
        return { binding, database_name: name, database_id: database.uuid, migrations_dir: migrationsDir }
    })

    // Throwaway keys: each deploy makes new ones, and the app resubscribes when they change.
    const vapidKeys = await generateVapidKeys()
    const {
        name,
        main,
        compatibility_date,
        compatibility_flags,
        rules,
        version_metadata,
        cache,
        durable_objects,
        migrations,
    } = experimental_readRawConfig({
        config: resolve(PACKAGE_ROOT, 'wrangler.jsonc'),
    }).rawConfig
    const previews = {
        cache,
        version_metadata,
        d1_databases: d1Databases,
        // Each preview gets its own objects and storage.
        durable_objects,
        // Its own accounts, so unreviewed PR code never sees a production session.
        services: [{ binding: 'AUTH', service: 'auth-worker-preview', entrypoint: 'SessionsEntrypoint' }],
        vars: {
            // Keep production error formatting enabled. This deployment-only mode accepts reports.
            // They go only into isolated per-PR databases, without private scoring or forwarding.
            NODE_ENV: 'production',
            REPORT_GATE_MODE: 'preview-open',
            CORS_ORIGINS: `https://pr-${pr}-frontend.${WORKERS_SUBDOMAIN}.workers.dev`,
            PREVIEW_WORKERS_SUBDOMAIN: WORKERS_SUBDOMAIN,
            VAPID_PUBLIC_KEY: vapidKeys.publicKey,
            VAPID_PRIVATE_KEY: vapidKeys.privateKey,
            // No SENTRY_DSN: previews would otherwise report into the production issue stream.
        },
    }

    // D1 CLI commands read top-level bindings. Both views target the same isolated databases.
    const config = {
        name,
        main,
        compatibility_date,
        compatibility_flags,
        rules,
        d1_databases: d1Databases,
        durable_objects,
        migrations,
        previews,
    }
    writeFileSync(resolve(PACKAGE_ROOT, out), `${JSON.stringify(config, null, 2)}\n`)
    writeFileSync(
        receiptPath,
        JSON.stringify(Object.fromEntries(d1Databases.map((db) => [db.database_name, db.database_id])))
    )
    // Never cache source IDs with the preview receipts.
    if (process.env.RUNNER_TEMP !== undefined) {
        const sources = Object.fromEntries(inventory.map((db) => [db.name, db.uuid]))
        writeFileSync(resolve(process.env.RUNNER_TEMP, 'd1-sources.json'), JSON.stringify(sources))
    }
    const outputPath = process.env.GITHUB_OUTPUT
    if (outputPath !== undefined && outputPath !== '') appendFileSync(outputPath, `reused=${reusable}\n`)
    logger.info({ out, databases: d1Databases.map(({ database_name }) => database_name) }, 'Preview config written')
}

const run = async () => {
    const pr = parseFlag('pr')
    if (pr === undefined || !/^\d+$/.test(pr)) {
        throw new Error('--pr <number> is required')
    }

    if (process.argv.includes('--destroy')) {
        await destroy(pr, await listDatabases())
        return
    }

    const out = parseFlag('out')
    if (out === undefined) {
        throw new Error('--out <path> is required when provisioning')
    }
    await provision(pr, out)
}

try {
    await run()
    process.exit(0)
} catch (error) {
    logger.error(error, 'Preview database command failed')
    process.exit(1)
}
