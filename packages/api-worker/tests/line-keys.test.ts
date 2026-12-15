import { expect, it } from 'vitest'

import { withLineKeys } from '../src/modules/transit/line-keys'

it('qualifies only names shared by different modes, preserving same-mode variants', () => {
    const keys = withLineKeys([
        { name: '2', transportMode: 'bus' },
        { name: '2', transportMode: 'tram' },
        { name: '2', transportMode: 'tram' },
        { name: '5', transportMode: 'stadtbahn' },
        { name: '5', transportMode: 'stadtbahn' },
    ])
    expect(keys.map((line) => line.key)).toEqual(['bus:2', 'tram:2', 'tram:2', '5', '5'])
})
