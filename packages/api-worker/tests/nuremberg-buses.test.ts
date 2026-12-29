import { CITIES } from '@freifahren/cities'
import { describe, expect, it } from 'vitest'

import { resolveLineColor } from '../src/db/seed/config'
import type { OsmElement } from '../src/db/seed/stations/overpass'

describe('Nürnberg city buses', () => {
    const seed = CITIES.nuremberg.seed

    it('keeps checked VAG buses below rail and tram and skips incomplete routes', () => {
        expect(seed.routeTypePriority).toEqual(['subway', 'light_rail', 'tram', 'bus'])
        expect(seed.operators).toContain('VAG')
        const pattern = new RegExp(seed.routeRefPatterns?.bus ?? '')
        expect(['36', '43', '44', '52', '97', '98', 'N1', '604', 'SEV'].filter((ref) => pattern.test(ref))).toEqual([
            '36',
            '43',
            '44',
        ])
        expect(resolveLineColor({ type: 'bus', ref: '43', tags: {} }, seed)).toBe(seed.colors.bus)
        // Both Plärrer (tram 10) and Rathaus have a platform C.
        expect(seed.stationCodeFromRef).toBe(false)
    })

    it('ships both Cramergasse routes with stop members and map geometry', async () => {
        const stops = (await import('../src/db/seed/snapshots/nuremberg/stations.json')).default as OsmElement[]
        const geometry = (await import('../src/db/seed/snapshots/nuremberg/route_geometries.json'))
            .default as OsmElement[]
        expect(
            stops.some(
                (el) => el.type === 'relation' && el.tags?.ref === '43' && el.tags.from === 'Dr.-Carlo-Schmid-Straße'
            )
        ).toBe(false)
        const platforms = new Set(
            stops.filter((el) => el.type === 'node' && el.tags?.name === 'Cramergasse').map((el) => el.id)
        )
        const ways = new Set(
            geometry.filter((el) => el.type === 'way' && (el.geometry?.length ?? 0) > 1).map((el) => el.id)
        )
        for (const ref of ['43', '44']) {
            const route = stops.find(
                (el) =>
                    el.type === 'relation' &&
                    el.tags?.route === 'bus' &&
                    el.tags.ref === ref &&
                    el.members.some((m) => m.type === 'node' && platforms.has(m.ref))
            )
            expect(route).toBeDefined()
            expect(
                geometry.some(
                    (el) =>
                        el.type === 'relation' &&
                        el.id === route?.id &&
                        el.members.some((m) => m.type === 'way' && ways.has(m.ref))
                )
            ).toBe(true)
        }
    })
})
