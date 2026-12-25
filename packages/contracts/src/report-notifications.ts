import { z } from 'zod'

// report-gate tells the API about every report it accepts. The API's ReportNotificationsEntrypoint
// applies channelsFor and fans out to the city's Telegram group and the app's push subscribers.

export const acceptedReportNotificationSchema = z
    .object({
        city: z.string().min(1).max(64),
        report: z
            .object({
                reportId: z.number().int().positive(),
                stationId: z.string().min(1).max(16),
                lineId: z.string().min(1).max(16).nullable(),
                directionId: z.string().min(1).max(16).nullable(),
                timestamp: z.iso.datetime(),
                source: z.enum(['web_app', 'mini_app', 'mobile_app', 'telegram']),
            })
            .strict(),
    })
    .strict()

export type AcceptedReportNotification = z.infer<typeof acceptedReportNotificationSchema>

export type ReportNotifications = {
    reportAccepted(input: AcceptedReportNotification): Promise<void>
}

export const channelsFor = (report: AcceptedReportNotification['report']): { telegram: boolean; push: boolean } => ({
    telegram: report.source !== 'telegram',
    push: true,
})
