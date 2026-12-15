// Shared city-registry types. Dependency-free plain TS so this package can be
// consumed unchanged by every toolchain in the monorepo (Vite build, the three
// Worker bundles, and the seed scripts). Do not import runtime dependencies here.

/** The transit route types the pipeline understands, in no particular order. */
export const ROUTE_TYPES = ['subway', 'tram', 'light_rail', 'train', 'bus'] as const

export type RouteType = (typeof ROUTE_TYPES)[number]

/** Rider-facing services in picker order. Route types remain the input for map styling. */
export const TRANSPORT_MODES = ['subway', 's_bahn', 'stadtbahn', 'tram', 'bus', 'train'] as const
export type TransportMode = (typeof TRANSPORT_MODES)[number]

/** `[longitude, latitude]` — GeoJSON/MapLibre order. */
export type LngLat = readonly [number, number]

/** `[west, south, east, north]` — GeoJSON bbox order. */
export type BBox = readonly [number, number, number, number]

/**
 * City-specific seed configuration. The pipeline-global tuning (Overpass
 * endpoint, merge threshold, geometry tolerance) is intentionally NOT here — it
 * doesn't vary by city and lives with the seed pipeline.
 */
export interface CitySeedConfig {
    /**
     * OSM `name` of the city boundary relation, when it differs from `displayName`
     * ("Frankfurt am Main" vs. "Frankfurt"). Defaults to `displayName`.
     */
    osmAreaName?: string
    /**
     * OSM `admin_level` regex identifying the city boundary relation. Usually
     * 4–6 for a city-sized boundary.
     */
    adminLevel: string
    /**
     * OSM `operator` tag values whose route relations should be seeded.
     * Filtering by operator keeps the query focused without coupling the
     * pipeline to a hand-maintained list of line refs that drifts whenever the
     * network changes.
     */
    operators: readonly string[]
    /**
     * Optional operational area for the seeded stop set. Route relations remain
     * intact so their geometry and stop ordering come from one OSM snapshot.
     */
    stationBounds?: BBox
    /**
     * Route types ordered most-to-least prioritized — used to pick a single
     * "highest" route type when a station is served by several. Also the set of
     * OSM `route` values to include.
     */
    routeTypePriority: readonly [RouteType, ...RouteType[]]
    /**
     * OSM `route` values to fetch and seed as one of `routeTypePriority`, for
     * networks that tag a mode differently from how the app models it (Munich's
     * S-Bahn is `route=train`, but the app shows S-Bahn as `light_rail`). The
     * operator filter still decides which of those relations are seeded.
     */
    osmRouteTypeAliases?: Readonly<Record<string, RouteType>>
    /** Rider-facing service, matched against the original OSM route before aliases collapse it. */
    transportModeRules?: readonly {
        route: RouteType
        operator?: string
        refPattern?: string
        mode: TransportMode
    }[]
    /**
     * Optional per-route-type regex a line's `ref` must match to be seeded.
     * Route types absent from this map include every ref. Used to scope bus
     * coverage to a curated subset (e.g. Berlin MetroBus `^M\d+$`) — seeding
     * every city bus line would multiply the network for lines that are rarely
     * checked or reported.
     */
    routeRefPatterns?: Partial<Record<RouteType, string>>
    /** Shared brand color for a mode, used ahead of OSM tags. */
    colors: Partial<Record<RouteType, string>>
    /** First matching service or line wins over the mode color. Patterns match normalized refs. */
    lineColorPatterns?: Partial<Record<RouteType, readonly { pattern: string; color: string }[]>>
    /** Used when neither the operator nor OSM supplies a color. */
    defaultLineColor: string
    excludeLineRefPatterns?: readonly string[]
    /**
     * OSM station name -> name to seed, for stations OSM names inconsistently across modes
     * (DB's "München Ost" vs. MVG's "Ostbahnhof"). Proximate stations only merge when
     * their names match, so this is also what joins such a split station back together.
     */
    stationNameOverrides?: Readonly<Record<string, string>>
    /**
     * Use a node's plain `ref` tag as the station id when it has no DS100/railway ref.
     * Defaults to true. Set false where `ref` carries line or track numbers instead of a
     * station code (Munich tags "U3;U6" and "6/4"); those stations then fall back to `n<nodeId>`.
     */
    stationCodeFromRef?: boolean
    /**
     * Narrows `stationCodeFromRef`: only a `ref` matching this regex counts as a station code.
     * For networks where `ref` mixes real codes (Köln's "KALF") with platform letters ("A", "B")
     * that would otherwise collapse every such stop into one station.
     */
    stationCodeRefPattern?: string
}

/**
 * Per-city language/extraction profile for the Telegram bot. Extraction logic
 * stays city-agnostic and reads everything it needs from here.
 */
export interface CityTelegramProfile {
    /** Inspector-report vocabulary the LLM prompt highlights to the model. */
    inspectorKeywords: string
    /** Free-text reminder of the local circular-line name. Empty = no circular line. */
    circularLineAlias: string
    /** Regex source recognizing user shorthand for the circular line. Empty = no circular line. */
    circularLinePattern: string
    /**
     * Prompt sentence about lines OUTSIDE the seeded network, so the model still
     * extracts a station from sightings on them instead of treating them as
     * non-reports. Which lines these are depends entirely on what the city seeds
     * (Berlin seeds MetroBus but not the ~280 other BVG bus lines), so the whole
     * sentence lives here rather than in the extractor. Empty = omit it.
     */
    untrackedLinesNote: string
    /**
     * `[pattern, replacement]` regex-source pairs applied during normalization
     * so user-typed abbreviations match canonical names (e.g. "str." -> "strasse").
     * Patterns are matched globally after lowercasing and letter folding.
     */
    abbreviations: readonly (readonly [string, string])[]
    /**
     * Few-shot examples appended to the extraction prompt, in the local
     * language. Empty string disables few-shot.
     */
    promptExamples: string
}

/**
 * Public community channels surfaced in the app for a city. Only genuinely per-city
 * channels live here — Instagram/GitHub are shared across all cities (one account
 * each) and stay as frontend constants.
 */
export interface CityCommunity {
    /** Telegram group handle reports are synced with (e.g. `@FreiFahren_BE`). Omit when the city has no group yet. */
    telegramHandle?: string
    /** Telegram chat receiving app-originated reports and supplying trusted bot reports. */
    telegramChatId?: string
    reporterCount?: { min: number; max: number }
}

/** Operational report controls that intentionally vary by city. */
export interface CityReportingConfig {
    /** Forward accepted app reports into the city's Telegram group. */
    telegramForwardingEnabled: boolean
    /** Override the weekend share of the city's weekday report target. */
    predictionWeekendMultiplier?: number
}

/**
 * Basemap tile-build inputs for a city. Consumed by the tile-server pipeline
 * (packages/tile-server). The archive's suggested view is derived from `map`
 * (center + zoom), so there is no separate view to keep in sync here.
 */
export interface CityTiles {
    /** Geofabrik OSM extract the basemap is built from. */
    osmUrl: string
    /** Further extracts merged in before cropping, for areas that straddle a Geofabrik border. */
    extraOsmUrls?: readonly string[]
    /** Crop this regional extract to `map.bounds` before generating the archive. */
    clipToMapBounds?: boolean
}

/** Map defaults for the city's basemap. */
export interface CityMap {
    /** Initial map center. */
    center: LngLat
    /** Initial zoom level. */
    zoom: number
    /** Metro-area extent. It has to contain every seeded station; see `basemapBounds`. */
    bounds: BBox
    /** URL of the MapLibre style JSON served by the tile-server. */
    styleUrl: string
}

// About 1.7 km in `[longitude, latitude]` degrees. A selected station is framed above the detail
// sheet at street zoom, which takes more than half a screen of map on every side of it.
const BASEMAP_MARGIN: LngLat = [0.025, 0.015]

/**
 * The box the basemap archive is cropped to and the app keeps the camera inside: `map.bounds`
 * plus a margin, so a station on the edge of the bounds can still be brought to the middle of
 * the screen without the camera leaving the basemap.
 */
export function basemapBounds(map: CityMap): [number, number, number, number] {
    const [west, south, east, north] = map.bounds
    const [lng, lat] = BASEMAP_MARGIN
    const round = (degrees: number) => Number(degrees.toFixed(6))
    return [round(west - lng), round(south - lat), round(east + lng), round(north + lat)]
}

/**
 * A single city's complete configuration. City is a runtime dimension resolved
 * from the hostname (or an explicit `?city=` param on the API); this registry is
 * the single source of truth for everything that differs between cities.
 */
export interface CityConfig extends CityDatabaseConfig {
    /** Stable identifier used as the registry key and the API `?city=` value. */
    slug: string
    /** Subdomain the city is served from (`<subdomain>.freifahren.org`). */
    subdomain: string
    /** Further subdomains that resolve to this city, e.g. an English name next to the local one. */
    subdomainAliases?: readonly string[]
    /** Human-readable name shown in the UI. */
    displayName: string
    /** Canonical web app origin used in links for this city. */
    publicAppUrl: string
    listed?: boolean
    /** BCP-47 language tag for the city's primary language. */
    lang: string
    /** IANA timezone used to bucket reports into local service hours. */
    timezone: string
    reporting: CityReportingConfig
    map: CityMap
    /** Basemap tile-build inputs. Every city ships with a basemap. */
    tiles: CityTiles
    seed: CitySeedConfig
    telegram: CityTelegramProfile
    community: CityCommunity
}

/** The D1 resources provisioned for each city. */
export interface CityDatabaseConfig {
    /** D1 database name. */
    dbName: string
    /** Static Worker binding name for this city's D1 database. */
    dbBinding: string
}
