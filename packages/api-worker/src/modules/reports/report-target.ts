import type { DateTime } from 'luxon'

const STATIONS_PER_TARGET_SLOT = 200
const DEFAULT_WEEKEND_MULTIPLIER = 0.5

const dailyFactor = (hour: number): number => {
    if (hour < 5) return 0.05
    if (hour < 9) return 0.05 + ((hour - 5) / 4) * 0.95
    if (hour < 16) return 1
    if (hour < 21) return 1 - ((hour - 16) / 5) * 0.75
    return 0.25 - ((hour - 21) / 3) * 0.2
}

export const calculateReportTarget = ({
    localTime,
    mappedStationCount,
    weekendMultiplier = DEFAULT_WEEKEND_MULTIPLIER,
}: {
    localTime: DateTime
    mappedStationCount: number
    weekendMultiplier?: number
}): number => {
    const cityMaximum = Math.max(1, Math.ceil(mappedStationCount / STATIONS_PER_TARGET_SLOT))
    const hour = localTime.hour + localTime.minute / 60
    const dayMultiplier = localTime.weekday >= 6 ? weekendMultiplier : 1
    const target = Math.round(cityMaximum * dailyFactor(hour) * dayMultiplier)
    return Math.max(1, Math.min(cityMaximum, target))
}
