import { WorkerEntrypoint } from 'cloudflare:workers'
import {
    type AcceptedReportNotification,
    acceptedReportNotificationSchema,
    type ReportNotifications,
} from '@freifahren/contracts/report-notifications'
import { createLogger } from '@freifahren/worker-kit/logger'

import { type Bindings } from '../../app-env'

import { ReportNotificationsService } from './report-notifications-service'

export class ReportNotificationsEntrypoint extends WorkerEntrypoint<Bindings> implements ReportNotifications {
    async reportAccepted(input: AcceptedReportNotification): Promise<void> {
        const parsed = acceptedReportNotificationSchema.parse(input)
        const logger = createLogger(this.env.LOG_LEVEL ?? 'info')
        await new ReportNotificationsService({ env: this.env, logger }).announce(parsed)
    }
}
