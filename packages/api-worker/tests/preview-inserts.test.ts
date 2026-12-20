import { expect, it } from 'vitest'

import { previewInserts } from '../src/db/preview-inserts'

it('splits on UTF-8 bytes including separators and the conflict clause', () => {
    const rows = ["('ö')", "('ü')", "('a')"]
    expect(previewInserts('P', rows, 'S', 15)).toEqual(["P('ö'),('ü')S", "P('a')S"])
    expect(previewInserts('P', rows, 'S', 14)).toEqual(["P('ö')S", "P('ü'),('a')S"])
    expect(previewInserts('P', [], 'S')).toEqual([])
    expect(() => previewInserts('P', rows, 'S', 7)).toThrow(RangeError)
})
