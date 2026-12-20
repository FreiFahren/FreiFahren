import type { CitySlug } from '@freifahren/cities'

/** Ids a reseed dropped, each mapped to the station or line that now stands in for it. */
export interface RetiredIds {
    pruneUnserved?: boolean
    stationsByLine?: Readonly<Record<string, Readonly<Record<string, string>>>>
    stations: Readonly<Record<string, string>>
    lines: Readonly<Record<string, string>>
}

export const NO_RETIRED_IDS: RetiredIds = { stations: {}, lines: {} }

/** The report columns holding each kind of id. */
export const REPORT_ID_COLUMNS = { stations: ['station_id', 'direction_id'], lines: ['line_id'] } as const
export type RetiredIdKind = keyof typeof REPORT_ID_COLUMNS
export const RETIRED_ID_KINDS = Object.keys(REPORT_ID_COLUMNS) as RetiredIdKind[]

/*
 * Reports point at stations and lines by id, so a reseed that drops an id would leave every report
 * on it behind on a station no line serves any more. The import moves those reports onto the
 * replacement listed here and then prunes the dropped rows.
 *
 * An entry is harmless once applied, as it then matches no report. The dump refuses an entry whose
 * id is back in the dataset or whose replacement is missing, so the map cannot drift from the data.
 */
export const RETIRED_IDS: Partial<Record<CitySlug, RetiredIds>> = {
    // Platform letters and line numbers in OSM `ref` ("A", "12;15", "U1") were taken as station
    // Codes, which merged unrelated stops. Stops whose OSM nodes now merge with bus stops get a node id.
    cologne: {
        pruneUnserved: true,
        // Resolve A before merging the two 16 variants. On 16-a it was the terminus next to Olof-Palme-Allee.
        // On 16-b it was between Michaelshoven and Godorf.
        stationsByLine: {
            A: {
                '16-a': 'n293163167', // Max-Löbner-Straße
                '16-b': 'KSU', // Sürth Bahnhof
                '17': 'KSU',
                '18': 'n1387525679', // Efferen
            },
        },
        stations: {
            KALF: 'n27019148', // Alfter/Alanus Hochschule → Alfter / Alanus Hochschule
            U1: 'n1198542493', // Bonn Hauptbahnhof
            n3891067385: 'n444439692', // Bonner Wall
            KBHP: 'n31339928', // Bornheim
            KBLM: 'n31340049', // Brühl Mitte
            KBLN: 'n1133702278', // Brühl Nord
            KBRV: 'n31332993', // Brühl-Vochem
            n505829740: 'n444439682', // Chlodwigplatz
            KDDF: 'n31339932', // Dersdorf
            '12;15': 'n78586832', // Ebertplatz
            KFSN: 'n31343579', // Fischenich
            '12, 15': 'n256223387', // Florastraße
            KHRS: 'n1358128511', // Hersel
            KHTH: 'n31343889', // Hürth-Hermülheim
            n605463652: 'n266816285', // Junkersdorf
            n300403950: 'n292383178', // Neumarkt
            D: 'n298850698', // Rochusplatz
            KUDF: 'n1358196318', // Uedorf
            A: 'n60657803', // Universität on line 9 or when no line was recorded
            n750518011: 'n1358196319', // Urfeld (Stadtbahn) → Urfeld
            n1962291059: 'n259479281', // Venloer Straße/Gürtel
            'A;B': 'n265778202', // Vischeringstraße
            n4044525751: 'KKBH', // Waldecker Straße → Buchforst
            KWSL: 'n26612852', // Wesseling
            KWSN: 'n1359544278', // Wesseling Nord
            KWSS: 'n1358276513', // Wesseling Süd
            KWDG: 'n1358196322', // Widdig
            n597716086: 'n366953273', // Zollstock Südfriedhof
        },
        lines: { '16-a': '16', '16-b': '16' },
    },
    // Track numbers in OSM `ref` ("3;4") were taken as a station code, which merged the 708's
    // Uhlandstraße stop into the arena. Uhlandstraße's tram and U-Bahn stops now share one station.
    duesseldorf: {
        pruneUnserved: true,
        stationsByLine: { '3;4': { '708': 'n494329141' } }, // Uhlandstraße
        stations: {
            '3;4': 'n254190844', // MERKUR SPIEL-ARENA/Messe Nord on U78 and U81 or when no line was recorded
            n3790231089: 'n494329141', // Uhlandstraße
        },
        lines: {},
    },
}

export const retiredIdsFor = (city: string): RetiredIds =>
    (Object.hasOwn(RETIRED_IDS, city) ? RETIRED_IDS[city as CitySlug] : undefined) ?? NO_RETIRED_IDS

/** A report row (database column names) with any retired id swapped for its replacement. */
export const replaceRetiredIds = <Row extends Record<string, unknown>>(row: Row, retired: RetiredIds): Row => {
    const replaced: Record<string, unknown> = { ...row }
    for (const kind of RETIRED_ID_KINDS) {
        for (const column of REPORT_ID_COLUMNS[kind]) {
            const id = replaced[column]
            if (typeof id !== 'string' || !Object.hasOwn(retired[kind], id)) continue
            const byLine = kind === 'stations' ? retired.stationsByLine?.[id] : undefined
            const line = row.line_id
            replaced[column] =
                byLine && typeof line === 'string' && Object.hasOwn(byLine, line) ? byLine[line] : retired[kind][id]
        }
    }
    return replaced as Row
}
