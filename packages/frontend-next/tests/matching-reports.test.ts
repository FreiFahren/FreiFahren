import { defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';

import type { Report } from '@/api/reports';
import { findMatchingReports, parseReportReference, reportKey } from '@/lib/matching-reports';

const minute = 60_000;
const start = Date.parse('2026-11-29T12:00:00Z');
const now = start + 50 * minute;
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
  expiresAt: new Date(start + (at + 60) * minute).toISOString(),
  ...overrides,
});
const target = report('moritzplatz', 20);

describe('matching reports', () => {
  it('matches Hansaplatz and Zoo seventeen minutes apart with both directions missing', () => {
    const earlier = report('hansaplatz', 0, { lineId: 'U9', directionId: null });
    const later = report('zoo', 17 + 37 / 60, { lineId: 'U9', directionId: null });
    const u9 = [{ id: 'U9', isCircular: false }];
    const stops = [{ line: 'U9', from: 'hansaplatz', to: 'zoo' }];
    expect(findMatchingReports(earlier, [earlier, later], u9, stops, now)).toEqual([
      { kind: 'direction', agreement: 'unknown', report: later },
    ]);
    expect(findMatchingReports(later, [earlier, later], u9, stops, now)).toEqual([
      { kind: 'direction', agreement: 'unknown', report: earlier },
    ]);
  });

  it.each([{ isPredicted: true }, { optimisticId: 'pending' }])(
    'rejects an ineligible target in both directions (%j)',
    (overrides) => {
      const ineligible = { ...target, ...overrides };
      const earlier = report('kotti', 15);
      const history = [earlier, ineligible];
      expect(findMatchingReports(ineligible, history, lines, segments, now)).toEqual([]);
      expect(findMatchingReports(earlier, history, lines, segments, now)).toEqual([]);
    },
  );

  it('keeps recent expired support but requires the selected report to remain live', () => {
    const earlier = report('kotti', 15, { expiresAt: new Date(now + 1).toISOString() });
    expect(findMatchingReports(target, [target, earlier], lines, segments, now)).toHaveLength(1);
    expect(findMatchingReports(target, [target, earlier], lines, segments, now + 1)).toHaveLength(
      1,
    );
    expect(findMatchingReports(earlier, [target, earlier], lines, segments, now + 1)).toEqual([]);
    const expiredTarget = { ...target, expiresAt: new Date(now).toISOString() };
    expect(
      findMatchingReports(expiredTarget, [earlier, expiredTarget], lines, segments, now),
    ).toEqual([]);
  });

  it('accepts expired support at a twenty-minute gap but rejects it beyond that gap', () => {
    const earlier = report('kotti', 0, { expiresAt: new Date(now - 1).toISOString() });
    expect(
      findMatchingReports(report('moritzplatz', 20), [earlier], lines, segments, now),
    ).toHaveLength(1);
    expect(
      findMatchingReports(report('moritzplatz', 20.001), [earlier], lines, segments, now),
    ).toEqual([]);
  });

  it('uses the same twenty-minute fallback for expired same-station support', () => {
    const earlier = report('moritzplatz', 0, { expiresAt: new Date(now - 1).toISOString() });
    expect(
      findMatchingReports(report('moritzplatz', 20), [earlier], lines, segments, now),
    ).toHaveLength(1);
    expect(
      findMatchingReports(report('moritzplatz', 20.001), [earlier], lines, segments, now),
    ).toEqual([]);
  });

  it('returns multiple matching reports newest first and removes duplicate observations', () => {
    const reports = [
      report('hermannplatz', 12),
      report('kotti', 16),
      report('schoenleinstrasse', 14),
    ];
    expect(
      findMatchingReports(target, [target, ...reports, reports[0]], lines, segments, now).map(
        (m) => m.report.stationId,
      ),
    ).toEqual(['kotti', 'schoenleinstrasse', 'hermannplatz']);
  });

  it('accepts different destinations that describe the same forward direction', () => {
    expect(
      findMatchingReports(
        target,
        [report('kotti', 15, { directionId: 'alex' })],
        lines,
        segments,
        now,
      ),
    ).toHaveLength(1);
  });

  it('allows missing directions without claiming direction agreement', () => {
    expect(
      findMatchingReports(
        { ...target, directionId: null },
        [report('kotti', 15)],
        lines,
        segments,
        now,
      )[0],
    ).toMatchObject({ kind: 'direction', agreement: 'toward' });
    expect(
      findMatchingReports(
        target,
        [report('kotti', 15, { directionId: null })],
        lines,
        segments,
        now,
      ),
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
        now,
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
        now,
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
        now,
      ),
    ).toEqual([{ kind: 'direction', agreement: 'toward', report: report('kotti', 15) }]);
  });

  it('matches reports forty minutes apart while both remain live', () => {
    const earlier = report('kotti', 0);
    const later = report('moritzplatz', 40);
    expect(
      findMatchingReports(earlier, [earlier, later], lines, segments, now).map((m) => m.report),
    ).toEqual([later]);
    expect(
      findMatchingReports(later, [earlier, later], lines, segments, now).map((m) => m.report),
    ).toEqual([earlier]);
  });

  it('matches same-station reports forty minutes apart while both remain live', () => {
    const earlier = report('moritzplatz', 0);
    const later = report('moritzplatz', 40, { directionId: 'hermannplatz' });
    expect(findMatchingReports(later, [earlier, later], lines, segments, now)).toEqual([
      { kind: 'same_station', report: earlier },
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
      name: 'a live pair more than twenty minutes apart',
      earlier: report('kotti', -0.001),
      later: target,
      matches: true,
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
      expect(
        findMatchingReports(earlier, history, lines, segments, now).map((m) => m.report),
      ).toEqual(matches ? [later] : []);
      expect(
        findMatchingReports(later, history, lines, segments, now).map((m) => m.report),
      ).toEqual(matches ? [earlier] : []);
    },
  );

  it('returns earlier and later matches newest first without duplicate records', () => {
    const earlier = report('kotti', 15);
    const later = report('heinrich-heine', 25);
    expect(
      findMatchingReports(target, [later, earlier, later, target], lines, segments, now).map(
        (m) => m.report,
      ),
    ).toEqual([later, earlier]);
  });

  it('permits up to three stops without treating submission gaps as travel times', () => {
    expect(
      findMatchingReports(target, [report('hermannplatz', 17)], lines, segments, now),
    ).toHaveLength(1);
    expect(
      findMatchingReports(target, [report('hermannplatz', 19.999)], lines, segments, now),
    ).toHaveLength(1);
    expect(
      findMatchingReports(
        report('heinrich-heine', 20),
        [report('hermannplatz', 10)],
        lines,
        segments,
        now,
      ),
    ).toEqual([]);
  });

  it('allows all live same-station reports with compatible lines', () => {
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
        now,
      ).map((m) => m.kind),
    ).toEqual(['same_station', 'same_station', 'same_station', 'same_station', 'same_station']);
    expect(
      findMatchingReports(
        target,
        [report('moritzplatz', 15, { lineId: 'U1' })],
        lines,
        segments,
        now,
      ),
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
        now,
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
        now,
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
        now,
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
        now,
      ),
    ).toEqual([]);
    expect(
      findMatchingReports(
        { ...target, directionId: 'unknown' },
        [report('kotti', 15)],
        lines,
        segments,
        now,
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
