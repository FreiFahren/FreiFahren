import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { dumpReferenceTables } from '../src/db/seed/dump-reference-tables'
import {
    referenceImportSql,
    referenceSeedQuery,
    seedInputFingerprint,
    type ReferenceSeedState,
} from '../src/db/seed/reference-import'
import { segmentId } from '../src/db/seed/segments'

// Runs against a scratch database, not the shared seed: this suite rewrites whole tables and
// isolatedStorage is off. A small hand-built network keeps the generated SQL small enough to push
// through the runtime while still exercising the real dump against real D1.
const d1 = () => env.DB_RECONCILE

const STATIONS = ['s1', 's2', 's3', 's4']
const LINE = 'U1'

const segmentValues = (from: string, to: string, position: number) =>
    `(${segmentId(LINE, from, to)}, '${LINE}', '${from}', '${to}', ${position}, '#111111', '[[1,2],[3,4]]')`

const buildNetwork = () =>
    d1().exec(
        [
            'DELETE FROM segments;',
            'DELETE FROM line_stations;',
            'DELETE FROM reports;',
            'DELETE FROM reference_seed;',
            'DELETE FROM stations;',
            'DELETE FROM lines;',
            `INSERT INTO stations (id, name, lat, lng) VALUES ${STATIONS.map((id, i) => `('${id}', 'Station ${i}', ${52 + i / 100}, ${13 + i / 100})`).join(', ')};`,
            `INSERT INTO lines (id, name, type, is_circular, color) VALUES ('${LINE}', 'U1', 'subway', 0, '#111111');`,
            `INSERT INTO line_stations (line_id, station_id, "order") VALUES ${STATIONS.map((id, i) => `('${LINE}', '${id}', ${i})`).join(', ')};`,
            `INSERT INTO segments (id, line_id, from_station_id, to_station_id, position, color, coordinates) VALUES ${[
                segmentValues('s1', 's2', 0),
                segmentValues('s2', 's3', 1),
                segmentValues('s3', 's4', 2),
            ].join(', ')};`,
        ].join('\n')
    )

type Row = Record<string, unknown>

const rowsOf = async (table: string): Promise<Row[]> =>
    (await d1().prepare(`SELECT * FROM ${table} ORDER BY rowid`).all<Row>()).results

const applyDump = (dump: string) => d1().exec(dump.trim())

// A pair the build never produces, so it is unambiguously obsolete.
const insertObsoleteSegment = () =>
    d1().exec(
        `INSERT INTO segments (line_id, from_station_id, to_station_id, position, color, coordinates) VALUES ('${LINE}', 's4', 's1', 9, '#000000', '[[9,9],[8,8]]');`
    )

// A station and a line the build no longer produces, so no line_stations row covers them.
const insertDroppedRows = () =>
    d1().exec(
        `INSERT INTO stations (id, name, lat, lng) VALUES ('retired', 'Retired', 52.0, 13.0);
INSERT INTO lines (id, name, type, is_circular, color) VALUES ('U9', 'U9', 'subway', 0, '#999999');`
    )

let dump: string
let expectedSegments: Row[]

beforeAll(async () => {
    await applyD1Migrations(d1(), env.TEST_MIGRATIONS)
})

beforeEach(async () => {
    await buildNetwork()
    dump = await dumpReferenceTables(d1())
    expectedSegments = await rowsOf('segments')
})

describe('dumpReferenceTables', () => {
    it('replays batched preview data twice without changing the reference network', async () => {
        const packed = await dumpReferenceTables(d1(), undefined, true)
        expect(packed.length).toBeLessThan(dump.length)
        await d1().exec('DELETE FROM segments;')
        await applyDump(packed)
        await applyDump(packed)
        expect(await dumpReferenceTables(d1())).toBe(dump)
    })

    it('produces identical seed SQL for the same reference rows in a different storage order', async () => {
        await d1().exec('UPDATE stations SET rowid = -rowid;')

        expect(await dumpReferenceTables(d1())).toBe(dump)
    })

    it('skips only a previously applied seed with the same transit schema and data', async () => {
        const plan = async (city = 'berlin', force = false) => {
            const state = await d1().prepare(referenceSeedQuery(city)).first<ReferenceSeedState>()
            if (!state) throw new Error('Missing seed state')
            return referenceImportSql({ city, dump: await dumpReferenceTables(d1()), state, inputs: null, force })
        }

        const initial = await plan()
        if (!initial) throw new Error('Expected an initial import')
        await applyDump(initial)
        expect(await plan()).toBeNull()
        expect(await plan('leipzig')).not.toBeNull()
        expect(await plan('berlin', true)).not.toBeNull()

        await d1().exec('CREATE INDEX reports_test_source ON reports(source);')
        expect(await plan()).toBeNull()
        await d1().exec('DROP INDEX reports_test_source;')
        await d1().exec('CREATE INDEX stations_test_name ON stations(name);')
        expect(await plan()).not.toBeNull()
        await d1().exec('DROP INDEX stations_test_name;')
        await d1().exec("UPDATE stations SET name = 'new name' WHERE id = 's1';")
        expect(await plan()).not.toBeNull()
    })

    it('records build inputs only for the imported city and its current transit schema', async () => {
        const read = async (city: string) => {
            const state = await d1().prepare(referenceSeedQuery(city)).first<ReferenceSeedState>()
            if (!state) throw new Error('Missing seed state')
            return state
        }
        const state = await read('berlin')
        const inputs = seedInputFingerprint('checkout-a', state.reference_schema)
        expect(inputs).not.toBeNull()
        const initial = referenceImportSql({ city: 'berlin', dump, state, inputs, force: false })
        if (!initial) throw new Error('Expected an initial import')
        await applyDump(initial)
        expect((await read('berlin')).previous_inputs).toBe(inputs)
        expect((await read('leipzig')).previous_inputs).toBeNull()
        expect(seedInputFingerprint(undefined, state.reference_schema)).toBeNull()
        expect(seedInputFingerprint('checkout-b', state.reference_schema)).not.toBe(inputs)

        await d1().exec('CREATE INDEX stations_seed_check ON stations(name);')
        try {
            const changed = await read('berlin')
            expect(seedInputFingerprint('checkout-a', changed.reference_schema)).not.toBe(changed.previous_inputs)
        } finally {
            await d1().exec('DROP INDEX stations_seed_check;')
        }
    })

    it('restores rows that are missing from the target', async () => {
        await d1().exec(`DELETE FROM segments WHERE from_station_id = 's2';`)

        await applyDump(dump)

        expect(await rowsOf('segments')).toEqual(expectedSegments)
    })

    it('refreshes rows whose content drifted', async () => {
        await d1().exec(`UPDATE segments SET color = '#ffffff';`)
        await d1().exec(`UPDATE stations SET name = 'stale';`)

        await applyDump(dump)

        expect(await rowsOf('segments')).toEqual(expectedSegments)
        expect((await rowsOf('stations')).every((row) => row.name !== 'stale')).toBe(true)
    })

    it('removes rows that are no longer in the snapshot', async () => {
        await insertObsoleteSegment()

        await applyDump(dump)

        expect(await rowsOf('segments')).toEqual(expectedSegments)
    })

    // The marker must not be self-inverse: an interrupted load leaves rows already marked, and a
    // retry that flipped them back would let obsolete rows escape the sweep.
    it('converges when a partially applied load is retried', async () => {
        await insertObsoleteSegment()
        const marker = dump
            .trim()
            .split('\n')
            .find((statement) => statement.startsWith('UPDATE segments SET'))
        await d1().exec(marker!)

        await applyDump(dump)

        expect(await rowsOf('segments')).toEqual(expectedSegments)
    })

    it('applies cleanly twice', async () => {
        await applyDump(dump)
        await applyDump(dump)

        expect(await rowsOf('segments')).toEqual(expectedSegments)
    })

    // reports references stations and lines with ON DELETE no action, so deleting a row a report
    // points at would fail the load or orphan user data.
    it('leaves unserved rows alone by default', async () => {
        await insertDroppedRows()
        await applyDump(dump)
        expect((await rowsOf('stations')).map((row) => row.id)).toContain('retired')
        expect((await rowsOf('lines')).map((row) => row.id)).toContain('U9')
    })

    it('keeps a dropped station and line while a report still points at them', async () => {
        const pruning = await dumpReferenceTables(d1(), { stations: {}, lines: {}, pruneUnserved: true })
        await insertDroppedRows()
        await d1().exec(
            `INSERT INTO reports (station_id, line_id, source) VALUES ('retired', 'U9', 'telegram');
INSERT INTO reports (station_id, direction_id, source) VALUES ('s1', 'retired', 'telegram');`
        )

        await applyDump(pruning)

        expect((await rowsOf('stations')).some((row) => row.id === 'retired')).toBe(true)
        expect((await rowsOf('lines')).some((row) => row.id === 'U9')).toBe(true)
        expect(await rowsOf('reports')).toHaveLength(2)
    })

    it('prunes stations and lines the dataset dropped', async () => {
        const pruning = await dumpReferenceTables(d1(), { stations: {}, lines: {}, pruneUnserved: true })
        await insertDroppedRows()
        // A report with no line or direction must not stop the prune: NOT IN over a NULL matches nothing.
        await d1().exec(`INSERT INTO reports (station_id, source) VALUES ('s1', 'telegram');`)

        await applyDump(pruning)

        expect((await rowsOf('stations')).map((row) => row.id)).toEqual(STATIONS)
        expect((await rowsOf('lines')).map((row) => row.id)).toEqual([LINE])
        expect(await rowsOf('reports')).toHaveLength(1)
    })

    it('moves reports off retired ids onto their replacement before pruning', async () => {
        const retiring = await dumpReferenceTables(d1(), {
            pruneUnserved: true,
            stations: { retired: 's1' },
            lines: { U9: LINE },
            stationsByLine: { retired: { U9: 's3' } },
        })
        await insertDroppedRows()
        await d1().exec(
            `INSERT INTO reports (station_id, line_id, direction_id, source) VALUES ('retired', 'U9', 'retired', 'telegram');
INSERT INTO reports (station_id, line_id, direction_id, source) VALUES ('s2', '${LINE}', 's4', 'telegram');`
        )

        await applyDump(retiring)

        const moved = (await rowsOf('reports')).map(({ station_id, line_id, direction_id }) => [
            station_id,
            line_id,
            direction_id,
        ])
        expect(moved).toEqual([
            ['s3', LINE, 's3'],
            ['s2', LINE, 's4'],
        ])
        expect((await rowsOf('stations')).map((row) => row.id)).toEqual(STATIONS)
        expect((await rowsOf('lines')).map((row) => row.id)).toEqual([LINE])
    })

    it('refuses a retired id that is back in the dataset or has no replacement', async () => {
        await expect(dumpReferenceTables(d1(), { stations: { s2: 's1' }, lines: {} })).rejects.toThrow(
            'back in the dataset'
        )
        await expect(dumpReferenceTables(d1(), { stations: { retired: 'gone' }, lines: {} })).rejects.toThrow(
            'not in the dataset'
        )
    })

    it('keeps segment ids stable across a reload', async () => {
        const before = await rowsOf('segments')

        await d1().exec(`UPDATE segments SET id = id + 100000;`)
        await applyDump(dump)

        expect(await rowsOf('segments')).toEqual(before)
    })
})
