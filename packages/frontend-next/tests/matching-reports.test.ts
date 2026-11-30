import { defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';

import type { Report } from '@/api/reports';
import { findMatchingReports, parseReportReference, reportKey } from '@/lib/matching-reports';

const minute = 60_000;
const start = Date.parse('2026-11-29T12:00:00Z');
const stations = [
  'hermannplatz',
  'schoenleinstrasse',
  'kotti',
  'moritzplatz',
  'heinrich-heine',
  'alex',
  'wittenau',
];
const lines = [{ id: 'U8', isCircular: false }];
const segments = stations.slice(1).map((to, i) => ({ line: 'U8', from: stations[i], to }));
const report = (stationId: string, at: number, overrides: Partial<Report> = {}): Report => ({
  stationId,
  timestamp: new Date(start + at * minute).toISOString(),
  lineId: 'U8',
  directionId: 'wittenau',
  isPredicted: false,
  expiresAt: new Date(start + (at + 15) * minute).toISOString(),
  ...overrides,
});
const target = report('moritzplatz', 20);

describe('matching reports', () => {
  it('matches Hansaplatz and Zoo seventeen minutes apart with both directions missing', () => {
    const earlier = report('hansaplatz', 0, { lineId: 'U9', directionId: null });
    const later = report('zoo', 17 + 37 / 60, { lineId: 'U9', directionId: null });
    const u9 = [{ id: 'U9', isCircular: false }];
    const stops = [{ line: 'U9', from: 'hansaplatz', to: 'zoo' }];
    expect(findMatchingReports(earlier, [earlier, later], u9, stops)).toEqual([
      { kind: 'direction', agreement: 'unknown', report: later },
    ]);
    expect(findMatchingReports(later, [earlier, later], u9, stops)).toEqual([
      { kind: 'direction', agreement: 'unknown', report: earlier },
    ]);
  });

  it.each([{ isPredicted: true }, { optimisticId: 'pending' }])(
    'rejects an ineligible target in both directions (%j)',
    (overrides) => {
      const ineligible = { ...target, ...overrides };
      const earlier = report('kotti', 15);
      const history = [earlier, ineligible];
      expect(findMatchingReports(ineligible, history, lines, segments)).toEqual([]);
      expect(findMatchingReports(earlier, history, lines, segments)).toEqual([]);
    },
  );

  it('finds Kotti to Moritzplatz five minutes later, including expired supporting reports', () => {
    const earlier = report('kotti', 15, { expiresAt: new Date(start + 19 * minute).toISOString() });
    expect(findMatchingReports(target, [target, earlier], lines, segments)).toEqual([
      { kind: 'direction', agreement: 'matching', report: earlier },
    ]);
  });

  it('returns multiple matching reports newest first and removes duplicate observations', () => {
    const reports = [
      report('hermannplatz', 12),
      report('kotti', 16),
      report('schoenleinstrasse', 14),
    ];
    expect(
      findMatchingReports(target, [target, ...reports, reports[0]], lines, segments).map(
        (m) => m.report.stationId,
      ),
    ).toEqual(['kotti', 'schoenleinstrasse', 'hermannplatz']);
  });

  it('accepts different destinations that describe the same forward direction', () => {
    expect(
      findMatchingReports(target, [report('kotti', 15, { directionId: 'alex' })], lines, segments),
    ).toHaveLength(1);
  });

  it('allows missing directions without claiming direction agreement', () => {
    expect(
      findMatchingReports(
        { ...target, directionId: null },
        [report('kotti', 15)],
        lines,
        segments,
      )[0],
    ).toMatchObject({ kind: 'direction', agreement: 'toward' });
    expect(
      findMatchingReports(target, [report('kotti', 15, { directionId: null })], lines, segments),
    ).toEqual([
      {
        kind: 'direction',
        agreement: 'unknown',
        report: report('kotti', 15, { directionId: null }),
      },
    ]);
    expect(
      findMatchingReports(
        { ...target, directionId: null },
        [report('kotti', 15, { directionId: null })],
        lines,
        segments,
      )[0],
    ).toMatchObject({ kind: 'direction', agreement: 'unknown' });
  });

  it('rejects an earlier direction away from the target and reports on another line', () => {
    expect(
      findMatchingReports(
        target,
        [
          report('kotti', 15, { directionId: 'hermannplatz' }),
          report('kotti', 15, { lineId: 'U1' }),
        ],
        lines,
        segments,
      ),
    ).toEqual([]);
  });

  it('allows a later direction change without claiming both directions match', () => {
    expect(
      findMatchingReports(
        { ...target, directionId: 'hermannplatz' },
        [report('kotti', 15)],
        lines,
        segments,
      ),
    ).toEqual([{ kind: 'direction', agreement: 'toward', report: report('kotti', 15) }]);
  });

  it('uses the inclusive twenty-minute pair window in both chronological directions', () => {
    expect(
      findMatchingReports(
        target,
        [
          report('kotti', 0),
          report('kotti', 18),
          report('kotti', -0.001),
          report('kotti', 18.001),
          report('kotti', 19.999),
          report('kotti', 20),
          report('kotti', 21),
          report('heinrich-heine', 40),
          report('heinrich-heine', 40.001),
        ],
        lines,
        segments,
      ).map((m) => m.report.timestamp),
    ).toEqual([
      report('heinrich-heine', 40).timestamp,
      report('kotti', 19.999).timestamp,
      report('kotti', 18.001).timestamp,
      report('kotti', 18).timestamp,
      report('kotti', 0).timestamp,
    ]);
  });

  it.each([
    { name: 'forward travel', earlier: report('kotti', 15), later: target, matches: true },
    {
      name: 'a later turnaround',
      earlier: report('kotti', 15),
      later: { ...target, directionId: 'hermannplatz' },
      matches: true,
    },
    {
      name: 'an unknown later direction',
      earlier: report('kotti', 15),
      later: { ...target, directionId: null },
      matches: true,
    },
    {
      name: 'an unknown earlier direction',
      earlier: report('kotti', 15, { directionId: null }),
      later: target,
      matches: true,
    },
    {
      name: 'an earlier direction away from the later station',
      earlier: report('kotti', 15, { directionId: 'hermannplatz' }),
      later: target,
      matches: false,
    },
    {
      name: 'opposing directions at the same station',
      earlier: report('moritzplatz', 15, { directionId: 'hermannplatz' }),
      later: target,
      matches: true,
    },
    {
      name: 'different lines',
      earlier: report('kotti', 15, { lineId: 'U1' }),
      later: target,
      matches: false,
    },
    { name: 'equal timestamps', earlier: report('kotti', 20), later: target, matches: false },
    {
      name: 'an expired pair window',
      earlier: report('kotti', -0.001),
      later: target,
      matches: false,
    },
    {
      name: 'too many stops',
      earlier: report('hermannplatz', 15),
      later: report('heinrich-heine', 20),
      matches: false,
    },
  ])(
    'is symmetric for $name while evaluating the earlier report first',
    ({ earlier, later, matches }) => {
      const history = [earlier, later];
      expect(findMatchingReports(earlier, history, lines, segments).map((m) => m.report)).toEqual(
        matches ? [later] : [],
      );
      expect(findMatchingReports(later, history, lines, segments).map((m) => m.report)).toEqual(
        matches ? [earlier] : [],
      );
    },
  );

  it('returns earlier and later matches newest first without duplicate records', () => {
    const earlier = report('kotti', 15);
    const later = report('heinrich-heine', 25);
    expect(
      findMatchingReports(target, [later, earlier, later, target], lines, segments).map(
        (m) => m.report,
      ),
    ).toEqual([later, earlier]);
  });

  it('permits up to three stops without treating submission gaps as travel times', () => {
    expect(findMatchingReports(target, [report('hermannplatz', 17)], lines, segments)).toHaveLength(
      1,
    );
    expect(
      findMatchingReports(target, [report('hermannplatz', 19.999)], lines, segments),
    ).toHaveLength(1);
    expect(
      findMatchingReports(
        report('heinrich-heine', 20),
        [report('hermannplatz', 10)],
        lines,
        segments,
      ),
    ).toEqual([]);
  });

  it('allows short gaps and opposing directions at the same station within ten minutes', () => {
    const older = report('moritzplatz', 10);
    expect(
      findMatchingReports(
        target,
        [
          older,
          report('moritzplatz', 9.99),
          report('moritzplatz', 19),
          report('moritzplatz', 18, { directionId: null }),
          report('moritzplatz', 19.9, { directionId: 'hermannplatz' }),
        ],
        lines,
        segments,
      ).map((m) => m.kind),
    ).toEqual(['same_station', 'same_station', 'same_station', 'same_station']);
    expect(
      findMatchingReports(target, [report('moritzplatz', 15, { lineId: 'U1' })], lines, segments),
    ).toEqual([]);
  });

  it('never treats predictions, pending local reports, or the report itself as evidence', () => {
    expect(
      findMatchingReports(
        target,
        [
          target,
          report('kotti', 15, { isPredicted: true }),
          report('kotti', 14, { optimisticId: 'pending' }),
        ],
        lines,
        segments,
      ),
    ).toEqual([]);
  });

  it('does not infer movement on circular lines or ambiguous routes', () => {
    expect(
      findMatchingReports(
        target,
        [report('kotti', 15)],
        [{ id: 'U8', isCircular: true }],
        segments,
      ),
    ).toEqual([]);
    const fork = [
      { line: 'U8', from: 'a', to: 'b' },
      { line: 'U8', from: 'a', to: 'c' },
      { line: 'U8', from: 'b', to: 'd' },
      { line: 'U8', from: 'c', to: 'd' },
      { line: 'U8', from: 'd', to: 'e' },
    ];
    expect(
      findMatchingReports(
        report('d', 20, { directionId: 'e' }),
        [report('a', 15, { directionId: 'e' })],
        lines,
        fork,
      ),
    ).toEqual([]);
  });

  it('requires the earlier movement direction to be present in the topology', () => {
    expect(
      findMatchingReports(
        { ...target, directionId: 'unknown' },
        [report('kotti', 15, { directionId: 'also-unknown' })],
        lines,
        segments,
      ),
    ).toEqual([]);
    expect(
      findMatchingReports(
        { ...target, directionId: 'unknown' },
        [report('kotti', 15)],
        lines,
        segments,
      ),
    ).toEqual([{ kind: 'direction', agreement: 'toward', report: report('kotti', 15) }]);
  });
});

describe('matching report links', () => {
  it('round-trips a report reference through a shareable URL without a backend ID', () => {
    const reference = {
      stationId: target.stationId,
      timestamp: target.timestamp,
      lineId: target.lineId,
      directionId: target.directionId,
    };
    const search = defaultParseSearch(defaultStringifySearch({ matchingReport: reference }));
    expect(parseReportReference(search.matchingReport)).toEqual(reference);
    expect(reportKey(reference)).toBe(reportKey(target));
  });

  it('rejects malformed or missing report references', () => {
    for (const value of [
      null,
      undefined,
      '6',
      {},
      { ...target, timestamp: 'invalid' },
      { ...target, lineId: 8 },
      { ...target, stationId: '' },
    ]) {
      expect(parseReportReference(value)).toBeUndefined();
    }
  });
});
