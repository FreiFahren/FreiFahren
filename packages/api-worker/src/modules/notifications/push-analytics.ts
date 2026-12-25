import type { Logger } from '@freifahren/worker-kit/logger'

import type { PushResult } from './web-push'

export type PushStats = Record<PushResult, number> & {
    kind: 'report' | 'test'
    // Devices seen in the last 30 minutes, those of them that were due a push, and those that
    // wait because they got one shortly before.
    subscribers: number
    recipients: number
    held: number
    // Pushes that covered several reports.
    digests: number
    delivery_duration_ms: number
}

const REQUEST_TIMEOUT_MS = 5_000

// One event per send, without any device identity, so reach can be compared with app usage.
export const createPushAnalytics =
    ({ apiKey, host, city, logger }: { apiKey?: string; host?: string; city: string; logger: Logger }) =>
    async (stats: PushStats): Promise<void> => {
        if (apiKey === undefined || apiKey === '') return
        try {
            const response = await fetch(`${(host ?? 'https://eu.i.posthog.com').replace(/\/$/, '')}/capture/`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    api_key: apiKey,
                    event: 'push_notifications_sent',
                    distinct_id: 'api-worker',
                    timestamp: new Date().toISOString(),
                    properties: { $lib: 'api-worker', $process_person_profile: false, city, ...stats },
                }),
                // The next pushes of the city wait for this.
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
            if (!response.ok) logger.warn({ status: response.status }, 'PostHog capture failed')
        } catch (error) {
            logger.warn({ err: error }, 'PostHog capture failed')
        }
    }
