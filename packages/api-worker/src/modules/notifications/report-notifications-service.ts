import { type AcceptedReportNotification, channelsFor } from '@freifahren/contracts/report-notifications'
import type { Logger } from '@freifahren/worker-kit/logger'

import { type Bindings, pushConfigured, reportError, resolveCityBySlug } from '../../app-env'

export class ReportNotificationsService {
    constructor(
        private readonly dependencies: {
            env: Bindings
            logger: Logger
        }
    ) {}

    async announce(input: AcceptedReportNotification): Promise<void> {
        const channels = channelsFor(input.report)
        const tasks: Promise<void>[] = []
        if (channels.push) tasks.push(this.sendPush(input))
        if (channels.telegram) tasks.push(this.sendTelegram(input))

        const results = await Promise.allSettled(tasks)
        for (const result of results) {
            if (result.status === 'rejected') {
                this.dependencies.logger.error(
                    {
                        city: input.city,
                        reportId: input.report.reportId,
                        reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
                    },
                    'Report notification channel failed'
                )
                reportError(result.reason, { tags: { task: 'report-notifications' } })
            }
        }
    }

    private async sendPush(input: AcceptedReportNotification): Promise<void> {
        const { env } = this.dependencies
        const { slug } = resolveCityBySlug(input.city)
        if (!pushConfigured(env)) return
        if (env.PUSH_DELIVERY === undefined) throw new Error('PUSH_DELIVERY binding is unavailable')
        await env.PUSH_DELIVERY.getByName(slug).accept(input)
    }

    private async sendTelegram(input: AcceptedReportNotification): Promise<void> {
        const { env } = this.dependencies
        const telegram = env.TELEGRAM_NOTIFICATIONS
        // Previews have no Telegram binding today; this keeps their test reports out of real groups
        // even if one is added.
        if (telegram === undefined || env.REPORT_GATE_MODE === 'preview-open') {
            this.dependencies.logger.debug(
                { city: input.city, reportId: input.report.reportId },
                'Skipped telegram notifications without a binding or in a preview'
            )
            return
        }
        await telegram.reportAccepted(input)
    }
}
