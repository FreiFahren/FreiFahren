import { DateTime } from 'luxon'
import { describe, expect, it } from 'vitest'

import { calculateReportTarget } from '../src/modules/reports/report-target'

describe('calculateReportTarget', () => {
    it.each([
        ['2024-01-15T00:00', 1263, undefined, 1],
        ['2024-01-15T05:00', 1263, undefined, 1],
        ['2024-01-15T07:00', 1263, undefined, 4],
        ['2024-01-15T09:00', 1263, undefined, 7],
        ['2024-01-15T16:00', 1263, undefined, 7],
        ['2024-01-15T18:30', 1263, undefined, 4],
        ['2024-01-15T21:00', 1263, undefined, 2],
        ['2024-01-15T23:59', 1263, undefined, 1],
        ['2024-01-15T12:00', 0, undefined, 1],
        ['2024-01-15T12:00', 200, undefined, 1],
        ['2024-01-15T12:00', 201, undefined, 2],
        ['2024-01-15T12:00', 846, undefined, 5],
        ['2024-01-15T12:00', 710, 0.15, 4],
        ['2024-01-13T12:00', 1263, undefined, 4],
        ['2024-01-14T12:00', 1263, undefined, 4],
        ['2024-01-13T12:00', 237, undefined, 1],
        ['2024-01-14T12:00', 710, undefined, 2],
        ['2024-01-14T12:00', 710, 0.15, 1],
    ])(
        'at %s with %i mapped stations and weekend multiplier %s returns %i',
        (iso, mappedStationCount, weekendMultiplier, expected) => {
            const localTime = DateTime.fromISO(iso, { zone: 'Europe/Berlin' })
            expect(calculateReportTarget({ localTime, mappedStationCount, weekendMultiplier })).toBe(expected)
        }
    )
})
