import { getCityDatabase } from '@freifahren/cities'

import { logger } from '../common/logger'

import { parseConfigArg, parseDatabasesArg } from './cli-args'
import { applyMigrations } from './migrate'
import { USERS_DATABASE } from './users'

// Without --city or --users, migrate every database, so all cities stay on one schema.
const migrate = () => {
    const remote = process.argv.includes('--remote')
    const target = remote ? 'remote' : 'local'
    const configPath = parseConfigArg()

    const { cities, users } = parseDatabasesArg()

    for (const city of cities) {
        const { dbBinding } = getCityDatabase(city)!
        logger.info({ city, binding: dbBinding, target, configPath }, 'Applying D1 migrations...')
        applyMigrations({ binding: dbBinding, remote, configPath })
    }
    if (users) {
        const { dbBinding } = USERS_DATABASE
        logger.info({ binding: dbBinding, target, configPath }, 'Applying users D1 migrations...')
        applyMigrations({ binding: dbBinding, remote, configPath })
    }
}

try {
    migrate()
    process.exit(0)
} catch (error) {
    logger.error(error, 'D1 migration failed')
    process.exit(1)
}
