// Seed configuration. City-specific inputs (operators, admin level, colors,
// Route-type priority) come from the shared `@freifahren/cities` registry; the
// Pipeline-global tuning below (Overpass endpoint, merge threshold, geometry
// Tolerance) doesn't vary by city and stays here with the pipeline.

import {
    getCity,
    isExcludedLineRef,
    stripModeMarker,
    type CityConfig,
    type CitySeedConfig,
    type RouteType,
    type TransportMode,
} from '@freifahren/cities'

// The seed pipeline runs as a single-city process. The city is selected via the
// SEED_CITY env var (the seed entry points set it from their `--city` flag),
// Defaulting to Berlin, and resolved once here so every transform reads the
// Constants below for that one city. In the Worker bundle SEED_CITY is unset, so
// This resolves to Berlin — unchanged from before.
const SEED_CITY_SLUG = process.env.SEED_CITY ?? 'berlin'

const CITY: CityConfig = (() => {
    const city = getCity(SEED_CITY_SLUG)
    if (!city) {
        throw new Error(`Unknown SEED_CITY="${SEED_CITY_SLUG}" — not in the @freifahren/cities registry`)
    }
    return city
})()

/** Slug of the city this seed run targets — used to namespace snapshots per city. */
export const SEED_CITY = CITY.slug

export type { RouteType }

export const ROUTE_TYPE_PRIORITY = CITY.seed.routeTypePriority
export const ROUTE_REF_PATTERNS: Partial<Record<RouteType, string>> = CITY.seed.routeRefPatterns ?? {}
export const ROUTE_COLORS: Partial<Record<RouteType, string>> = CITY.seed.colors

const OSM_ROUTE_TYPE_ALIASES: Readonly<Record<string, RouteType>> = CITY.seed.osmRouteTypeAliases ?? {}

/** Maps an OSM `route` value onto the app's route type; values without an alias pass through. */
export const toSeedRouteType = (osmRoute: string): string =>
    Object.hasOwn(OSM_ROUTE_TYPE_ALIASES, osmRoute) ? OSM_ROUTE_TYPE_ALIASES[osmRoute] : osmRoute

/** "S 1" -> "S1": some networks tag refs with a space, the app writes line names without one. */
export const seedLineRef = (osmRef: string): string => osmRef.replace(/^([A-Za-z]+)\s+(\d+)$/u, '$1$2')

const STATION_NAME_OVERRIDES: Readonly<Record<string, string>> = CITY.seed.stationNameOverrides ?? {}

// Overrides are used as written, which keeps a name that really starts with a lone "S" or "U".
export const canonicalStationName = (osmName: string): string =>
    Object.hasOwn(STATION_NAME_OVERRIDES, osmName) ? STATION_NAME_OVERRIDES[osmName] : stripModeMarker(osmName)

export const STATION_CODE_FROM_REF = CITY.seed.stationCodeFromRef ?? true
const STATION_CODE_REF_PATTERN =
    CITY.seed.stationCodeRefPattern !== undefined ? new RegExp(CITY.seed.stationCodeRefPattern) : null

/** Whether a plain OSM `ref` can serve as the station id: not a bare platform number, and matching the city's code pattern if it has one. */
export const isStationCodeRef = (ref: string | undefined): ref is string =>
    STATION_CODE_FROM_REF &&
    ref !== undefined &&
    ref !== '' &&
    /[^0-9]/u.test(ref) &&
    (STATION_CODE_REF_PATTERN === null || STATION_CODE_REF_PATTERN.test(ref))

/*
 * Two independent ref filters, both city config:
 * - `excludeLineRefPatterns` blacklists refs regardless of route type (Leipzig
 *   drops SEV, night and Messe services).
 * - `routeRefPatterns` whitelists refs per route type (Berlin seeds only
 *   MetroBus and X-lines `^[MX]\d+$` among buses). It has to be per type: a
 *   type-agnostic blacklist can't express "numeric bus refs out, numeric tram
 *   refs in".
 * `routeType` is optional so a caller with only a ref still gets the blacklist.
 */
export const isSeedLineRefIncluded = (ref: string, routeType?: string): boolean => {
    if (isExcludedLineRef(ref, CITY.seed.excludeLineRefPatterns)) return false
    const pattern = routeType !== undefined ? ROUTE_REF_PATTERNS[routeType as RouteType] : undefined
    return pattern === undefined || new RegExp(pattern).test(ref)
}

export const resolveTransportMode = (
    { type, ref, tags }: { type: RouteType; ref: string; tags: Record<string, string | undefined> },
    seed: CitySeedConfig = CITY.seed
): TransportMode => {
    const rule = seed.transportModeRules?.find(
        ({ route, operator, refPattern }) =>
            route === tags.route &&
            (operator === undefined || tags.operator?.split(';').some((name) => name.trim() === operator) === true) &&
            (refPattern === undefined || new RegExp(refPattern).test(ref))
    )
    return rule?.mode ?? (type === 'light_rail' ? 's_bahn' : type)
}

// Segments inherit their line's color. Apply operator branding before reading map tags.
export const resolveLineColor = (
    { type, ref, tags }: { type: RouteType; ref: string; tags: Record<string, string | undefined> },
    seed: CitySeedConfig = CITY.seed
): string => {
    const service = seed.lineColorPatterns?.[type]?.find(({ pattern }) => new RegExp(pattern).test(ref))
    if (service !== undefined) return service.color

    const configured = seed.colors[type]
    if (configured !== undefined) return configured

    for (const tag of [tags.colour, tags.color]) {
        const color = tag?.trim()
        if (color !== undefined && color !== '') return color
    }

    return seed.defaultLineColor
}

export const SEED_CONFIG = {
    city: CITY.seed.osmAreaName ?? CITY.displayName,
    adminLevel: CITY.seed.adminLevel,
    operators: CITY.seed.operators,
    stationBounds: CITY.seed.stationBounds,
    routeTypes: ROUTE_TYPE_PRIORITY,
    osmRouteValues: [...ROUTE_TYPE_PRIORITY, ...Object.keys(OSM_ROUTE_TYPE_ALIASES)],

    // The Overpass API configuration.
    overpass: {
        url: 'https://overpass-api.de/api/interpreter',
        timeoutSeconds: 180,
        fetchTimeoutMs: 200_000,
    },

    mergeThresholdMeters: 250, // The threshold in meters for merging proximate stations.
    geometrySimplificationTolerance: 0.00003, // Approx. 3m in latitude; keeps endpoints while reducing vertex count.
    routeColors: ROUTE_COLORS,
} as const
