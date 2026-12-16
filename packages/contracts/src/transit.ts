import { ROUTE_TYPES, TRANSPORT_MODES } from '@freifahren/cities'
import * as z from 'zod/mini'

const nonempty = z.string().check(z.minLength(1))

// The picker groups direction variants by key. A missing key collapses the entire
// network into one service, and a missing mode changes the map's visibility tiers.
export const transitLinesSchema = z
    .array(
        z.object({
            id: nonempty,
            key: nonempty,
            name: nonempty,
            type: z.enum(ROUTE_TYPES),
            transportMode: z.enum(TRANSPORT_MODES),
            isCircular: z.boolean(),
            color: z.string(),
            stations: z.array(nonempty),
        })
    )
    .check(z.minLength(1))

export type TransitLine = z.infer<typeof transitLinesSchema>[number]
