import { CITY_DATABASES } from '@freifahren/cities'
import { createLogger } from '@freifahren/worker-kit/logger'

import { type Bindings, reportError } from './app-env'
import { createD1Db } from './db'
import { pruneStalePushSubscriptions } from './modules/notifications/push-notifications-service'
import { clearExpiredReportMetadataForAllCities } from './modules/reports/report-metadata-retention'

export const pruneStalePushSubscriptionsForAllCities = async (env: Bindings, now: number = Date.now()) => {
    const logger = createLogger(env.LOG_LEVEL ?? 'info')
    let failed = false
    for (const [city, { dbBinding }] of Object.entries(CITY_DATABASES)) {
        const binding = (env as unknown as Record<string, D1Database | undefined>)[dbBinding]
        if (binding === undefined) {
            logger.error({ city, dbBinding }, 'City database binding missing; stale push subscriptions not pruned')
            continue
        }
        try {
            await pruneStalePushSubscriptions(createD1Db(binding), now)
            logger.info({ city }, 'Pruned stale push subscriptions')
        } catch (error) {
            logger.error(
                { city, error: error instanceof Error ? error.message : String(error) },
                'Pruning stale push subscriptions failed'
            )
            reportError(error, { tags: { task: 'push-subscription-retention', city } })
            failed = true
        }
    }
    if (failed) throw new Error('Pruning stale push subscriptions failed')
}

export const runNightlyJobs = async (env: Bindings, now: number = Date.now()) => {
    const errors: unknown[] = []
    try {
        await clearExpiredReportMetadataForAllCities(env, now)
    } catch (error) {
        errors.push(error)
    }
    try {
        await pruneStalePushSubscriptionsForAllCities(env, now)
    } catch (error) {
        errors.push(error)
    }
    if (errors[0] !== undefined) throw errors[0]
}
