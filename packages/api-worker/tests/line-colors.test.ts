import { CITIES, type CitySlug, type RouteType } from '@freifahren/cities'
import { describe, expect, it } from 'vitest'

import { resolveLineColor } from '../src/db/seed/config'

describe('seeded line colors', () => {
    const cases: [CitySlug, RouteType, string, string][] = [
        ['berlin', 'light_rail', 'S7', '#007734'],
        ['potsdam', 'bus', '692', '#922A7D'],
        ['potsdam', 'bus', 'X15', '#922A7D'],
        ['stuttgart', 'bus', '43', '#ED1B24'],
        ['leipzig', 'bus', '60E', '#951B81'],
        ['leipzig', 'bus', '89', '#951B81'],
        ['leipzig', 'bus', '2', '#BD6FA7'],
        ['leipzig', 'bus', '162', '#929292'],
        ['munich', 'bus', '50', '#E66432'],
        ['munich', 'bus', 'X30', '#46826E'],
        ['hannover', 'light_rail', 'S21', '#00844A'],
    ]

    it.each(cases)('uses %s branding for %s %s with or without OSM colors', (city, type, ref, expected) => {
        for (const tags of [{}, { colour: '#123456', color: '#654321' }]) {
            expect(resolveLineColor({ type, ref, tags }, CITIES[city].seed)).toBe(expected)
        }
    })

    it('keeps OSM colors for the same ref on another mode and skips blank tags', () => {
        const tram = { type: 'tram', ref: '2' } as const
        const color = (tags: Record<string, string>) => resolveLineColor({ ...tram, tags }, CITIES.leipzig.seed)
        expect(color({ colour: ' #ffcc00 ', color: '#123456' })).toBe('#ffcc00')
        expect(color({ colour: ' ', color: ' #ffcc00 ' })).toBe('#ffcc00')
        expect(color({})).toBe(CITIES.leipzig.seed.defaultLineColor)
    })
})
