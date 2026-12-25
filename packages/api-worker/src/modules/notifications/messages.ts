import type { CityConfig } from '@freifahren/cities'
import type { PushMessage, PushSubscriptionInput } from '@freifahren/contracts/push-notifications'

type Language = PushSubscriptionInput['language']

const LOCALE = { de: 'de-DE', en: 'en-GB' } satisfies Record<Language, string>

const TEXT = {
    de: {
        direction: (station: string) => `Richtung ${station}`,
        reported: (time: string) => `Um ${time} Uhr gemeldet`,
        digest: (count: number, city: string) => `${count} neue Meldungen in ${city}`,
        latest: (time: string, report: string) => `Zuletzt um ${time} Uhr: ${report}`,
        last: 'Letzte Benachrichtigung, bis du die App öffnest.',
    },
    en: {
        direction: (station: string) => `towards ${station}`,
        reported: (time: string) => `Reported at ${time}`,
        digest: (count: number, city: string) => `${count} new reports in ${city}`,
        latest: (time: string, report: string) => `Latest at ${time}: ${report}`,
        last: 'Last alert until you open the app.',
    },
} satisfies Record<Language, unknown>

type ReportDetails = {
    stationId: string
    stationName: string
    lineName?: string
    directionName?: string
    // When it was made, which can be minutes before it is sent.
    reportedAt: number
}

type City = Pick<CityConfig, 'displayName' | 'timezone'>

const clock = (language: Language, { timezone }: City, at: number): string =>
    new Intl.DateTimeFormat(LOCALE[language], { hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(at)

// Built for a glance at the lock screen while riding.
// The text names the station, then the line as on the train's sign: "Hermannplatz, U8 Wittenau".
const details = (language: Language, { stationName, lineName, directionName }: ReportDetails): string => {
    if (lineName === undefined) {
        return directionName === undefined ? stationName : `${stationName}, ${TEXT[language].direction(directionName)}`
    }
    return directionName === undefined ? `${stationName}, ${lineName}` : `${stationName}, ${lineName} ${directionName}`
}

export const reportMessage = (language: Language, city: City, report: ReportDetails): PushMessage => ({
    title: details(language, report),
    body: TEXT[language].reported(clock(language, city, report.reportedAt)),
    tag: `report-${report.stationId}`,
    path: `/reports/${encodeURIComponent(report.stationId)}`,
    timestamp: report.reportedAt,
    count: 1,
})

export const digestMessage = (language: Language, city: City, count: number, latest: ReportDetails): PushMessage => ({
    title: TEXT[language].digest(count, city.displayName),
    body: TEXT[language].latest(clock(language, city, latest.reportedAt), details(language, latest)),
    tag: 'reports-digest',
    path: '/reports',
    timestamp: latest.reportedAt,
    count,
})

// Silence after this push means the limit is reached, not that nothing happens, so it says so.
export const asLastOfSession = (language: Language, message: PushMessage): PushMessage => ({
    ...message,
    body: `${message.body}. ${TEXT[language].last}`,
})

// Marked as a test in the title, where a long station name can't cut it off.
export const testMessage = (language: Language, city: City, report: ReportDetails): PushMessage => {
    const message = reportMessage(language, city, report)
    return { ...message, title: `Test: ${message.title}`, tag: 'test' }
}
