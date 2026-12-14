import { describe, expect, it } from 'vitest'

import { RETIRED_IDS, replaceRetiredIds, retiredIdsFor } from '../src/db/seed/retired-ids'

describe('retired ids', () => {
    const retired = { stations: { old: 'new' }, lines: { 'U1-a': 'U1' } }

    it('swaps every retired id in a report row for its replacement', () => {
        const row = { report_id: 7, station_id: 'old', direction_id: 'old', line_id: 'U1-a', source: 'telegram' }

        expect(replaceRetiredIds(row, retired)).toEqual({
            report_id: 7,
            station_id: 'new',
            direction_id: 'new',
            line_id: 'U1',
            source: 'telegram',
        })
    })

    it.each([
        ['16-a', '16', 'n293163167'],
        ['16-b', '16', 'KSU'],
        ['17', '17', 'KSU'],
        ['18', '18', 'n1387525679'],
        ['9', '9', 'n60657803'],
        [null, null, 'n60657803'],
    ])('resolves Cologne A using the original line %s', (line, replacement, station) => {
        const row = { station_id: 'A', direction_id: 'A', line_id: line }
        expect(replaceRetiredIds(row, retiredIdsFor('cologne'))).toEqual({
            station_id: station,
            direction_id: station,
            line_id: replacement,
        })
    })

    it('leaves current ids and empty columns alone', () => {
        const row = { station_id: 'kept', direction_id: null, line_id: 'U2' }

        expect(replaceRetiredIds(row, retired)).toEqual(row)
    })

    it('has nothing to move for a city without retired ids', () => {
        expect(retiredIdsFor('berlin')).toEqual({ stations: {}, lines: {} })
        expect(retiredIdsFor('toString')).toEqual({ stations: {}, lines: {} })
    })

    // A replacement that is itself retired would leave reports on a pruned id after one pass.
    it.each(Object.entries(RETIRED_IDS))('maps %s ids straight to current ones', (_city, ids) => {
        expect(Object.values(ids!.stations).filter((id) => Object.hasOwn(ids!.stations, id))).toEqual([])
        expect(Object.values(ids!.lines).filter((id) => Object.hasOwn(ids!.lines, id))).toEqual([])
    })
})
