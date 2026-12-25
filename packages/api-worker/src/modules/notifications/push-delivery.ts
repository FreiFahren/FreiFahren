import type { AcceptedReportNotification } from '@freifahren/contracts/report-notifications'
import { channelsFor } from '@freifahren/contracts/report-notifications'
import { createLogger } from '@freifahren/worker-kit/logger'
import { ReportDelivery } from '@freifahren/worker-kit/report-delivery'

import {
    type Bindings,
    createCityDatabase,
    createCityServices,
    createPushNotificationsService,
    resolveCityBySlug,
} from '../../app-env'

import { NOTIFY_AFTER_CLOSE_MS, type PushNotificationsService } from './push-notifications-service'

type State = { city: string }

// The push channel: many devices per city, each with its own limits, which live on its subscription.
export class PushDelivery extends ReportDelivery<Bindings, State> {
    constructor(ctx: DurableObjectState, env: Bindings) {
        super(ctx, env, { maxReportAgeMs: NOTIFY_AFTER_CLOSE_MS, retentionMs: NOTIFY_AFTER_CLOSE_MS })
    }

    protected accepts({ report }: AcceptedReportNotification): boolean {
        return channelsFor(report).push
    }

    protected initialState(city: string): State {
        return { city }
    }

    protected async deliver({ city }: State, now: number): Promise<void> {
        const service = this.service(city)
        // Push was switched off by removing its keys.
        if (service.publicKey === null) {
            await this.stop()
            return
        }
        this.store.freeze()
        await service.deliverReports(this.store.all(), now)
        this.store.finish('sent')
    }

    protected async nextDelivery({ city }: State, now: number): Promise<number | null> {
        if (this.store.pending()) return now
        const due = await this.service(city).nextDelivery(this.store.all(), now)
        // One may have come in meanwhile.
        return this.store.pending() ? now : due
    }

    private service(slug: string): PushNotificationsService {
        const city = resolveCityBySlug(slug)
        const db = createCityDatabase(this.env, city)
        const { transitNetworkDataService } = createCityServices(db, city, this.ctx, this.env.CF_VERSION_METADATA?.id)
        const logger = createLogger(this.env.LOG_LEVEL ?? 'info')
        return createPushNotificationsService(this.env, db, transitNetworkDataService, logger, city)
    }
}
