import type { SubmitReportInput } from '@/api/reports';
import type { Line } from '@/api/transit';
import type { LineDetailLine } from '@/components/map/LineDetail';

function mergeStationOrder(variants: Line[]): string[] {
  const stations = [...variants[0]!.stations];
  const seen = new Set(stations);

  for (const variant of variants.slice(1)) {
    for (const [index, stationId] of variant.stations.entries()) {
      if (seen.has(stationId)) continue;

      const nextKnownStation = variant.stations.slice(index + 1).find((id) => seen.has(id));
      if (nextKnownStation) stations.splice(stations.indexOf(nextKnownStation), 0, stationId);
      else stations.push(stationId);
      seen.add(stationId);
    }
  }

  return stations;
}

/** A line as its detail shows it: the variants that share its key, merged into one. */
export function mergeLineVariants(
  lines: Line[] | undefined,
  key: string,
): LineDetailLine | undefined {
  const variants = lines
    ?.filter((line) => line.key === key)
    .sort((a, b) => b.stations.length - a.stations.length);
  if (!variants?.length) return undefined;
  const representative = variants[0];
  return {
    key: representative.key,
    name: representative.name,
    transportMode: representative.transportMode,
    color: representative.color,
    isCircular: variants.some((line) => line.isCircular),
    stations: mergeStationOrder(variants),
    variantIds: variants.map((line) => line.id),
  };
}

export function termini({ stations }: Line) {
  return stations.length < 2 ? [] : [stations[0], stations[stations.length - 1]];
}

/**
 * Pick the concrete `lines.id` variant to submit from the user's high-level selection.
 * Narrows by station membership first, then by terminus when a direction was picked.
 *
 * HACK: when the selection still matches multiple variants we fall back to the canonical
 * "-a" variant. Reporting should instead accept multiple candidate lines so the backend
 * can disambiguate from other signals — tracked in
 * https://linear.app/freifahren/issue/FRE-585/accept-multiple-candidate-lines-for-ambiguous-reports
 */
export function resolveLineId(input: SubmitReportInput, lines: Line[] | undefined): string | null {
  if (!input.lineKey || !lines) return null;

  const candidates = lines.filter(
    (l) => l.key === input.lineKey && l.stations.includes(input.stationId),
  );
  const direction = input.directionStationId;
  const matching = direction ? candidates.filter((line) => termini(line).includes(direction)) : [];
  const variants = matching.length ? matching : candidates;
  return variants.find((line) => line.id.endsWith('-a'))?.id ?? variants[0]?.id ?? null;
}
