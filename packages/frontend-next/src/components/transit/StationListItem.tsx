import { compareLineOrder, type Station, useLines } from '@/api/transit';
import { distinctLines } from '@/lib/transport-modes';
import { LineBadge } from '@/components/transit/LineBadge';
import { cn } from '@freifahren/ui/cn';

type StationListItemProps = {
  station: Station;
  onClick: () => void;
  selected?: boolean;
};

export function StationListItem({ station, onClick, selected }: StationListItemProps) {
  const { data: lines } = useLines();
  const stationLines = distinctLines(
    (lines ?? []).filter((line) => station.lines.includes(line.id)),
  ).sort(compareLineOrder);

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'hover:bg-muted focus-visible:bg-muted flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left outline-none',
        selected && 'bg-muted font-semibold',
      )}
    >
      <span className="shrink-0 text-sm">{station.name}</span>
      <div className="ml-auto flex min-w-0 gap-1 overflow-hidden">
        {stationLines.map(({ name }) => (
          <LineBadge key={name} name={name} className="shrink-0" />
        ))}
      </div>
    </button>
  );
}
