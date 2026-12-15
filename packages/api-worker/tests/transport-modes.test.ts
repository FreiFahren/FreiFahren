import { CITIES, type CitySlug, type RouteType, type TransportMode } from '@freifahren/cities'
import { describe, expect, it } from 'vitest'

import { resolveTransportMode } from '../src/db/seed/config'
import { appRequestWithRedirect } from './test-utils'

describe('rider-facing transport modes', () => {
    const cases: [CitySlug, RouteType, string, TransportMode, string?][] = [
        ['berlin', 'light_rail', 'S1', 's_bahn'],
        ['berlin', 'subway', 'U1', 'subway'],
        ['berlin', 'tram', 'M10', 'tram'],
        ['berlin', 'bus', 'M29', 'bus'],
        ['cologne', 'tram', '18', 'stadtbahn'],
        ['dresden', 'train', 'S1', 's_bahn'],
        ['duesseldorf', 'subway', 'U79', 'stadtbahn'],
        ['duesseldorf', 'tram', '701', 'tram'],
        ['frankfurt', 'subway', 'U1', 'subway'],
        ['hamburg', 'light_rail', 'S5', 's_bahn'],
        ['hannover', 'tram', '5', 'stadtbahn'],
        ['hannover', 'light_rail', '5', 'stadtbahn'],
        ['hannover', 'train', 'S5', 's_bahn'],
        ['karlsruhe', 'tram', 'S2', 'stadtbahn'],
        ['karlsruhe', 'light_rail', 'S2', 'stadtbahn'],
        ['karlsruhe', 'train', 'S31', 'stadtbahn', 'Albtal-Verkehrs-Gesellschaft mbH'],
        ['karlsruhe', 'train', 'S5', 'stadtbahn', 'Albtal-Verkehrs-Gesellschaft mbH;DB Regio'],
        ['karlsruhe', 'train', 'S3', 's_bahn', 'DB Regio Mitte'],
        ['leipzig', 'tram', '2', 'tram'],
        ['leipzig', 'bus', '2', 'bus'],
        ['munich', 'train', 'S7', 's_bahn'],
        ['nuremberg', 'train', 'S1', 's_bahn'],
        ['potsdam', 'light_rail', 'S7', 's_bahn'],
        ['stuttgart', 'light_rail', 'U1', 'stadtbahn'],
        ['stuttgart', 'train', 'S1', 's_bahn'],
        ['stuttgart', 'tram', '10', 'stadtbahn'],
        ['stuttgart', 'bus', '10', 'bus'],
    ]
    it.each(cases)('%s OSM %s %s becomes %s', (city, route, ref, expected, operator) => {
        const seed = CITIES[city].seed
        const type = seed.osmRouteTypeAliases?.[route] ?? route
        expect(resolveTransportMode({ type, ref, tags: { route, operator } }, seed)).toBe(expected)
    })

    it('serves the seeded mode alongside the existing route type', async () => {
        const response = await appRequestWithRedirect('/transit/lines')
        expect(response.status).toBe(200)
        expect(await response.json()).toContainEqual(
            expect.objectContaining({ name: 'S1', type: 'light_rail', transportMode: 's_bahn' })
        )
    })
})
