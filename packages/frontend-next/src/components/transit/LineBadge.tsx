import { useTranslation } from 'react-i18next';
import { Badge } from '@freifahren/ui/badge';
import { cn } from '@freifahren/ui/cn';
import { useLines } from '@/api/transit';
import { MODE_NAMESPACE } from '@/lib/transport-modes.i18n';

export function LineBadge({ lineKey, className }: { lineKey: string; className?: string }) {
  const { data: lines } = useLines();
  const { t } = useTranslation(MODE_NAMESPACE);
  const line = lines?.find((candidate) => candidate.key === lineKey);
  const qualified = line && line.name !== line.key;
  return (
    <Badge
      className={cn(
        'h-7 w-12 rounded-sm px-2 text-xs font-semibold text-white',
        className,
        qualified && 'w-auto',
      )}
      style={line?.color ? { backgroundColor: line.color } : undefined}
    >
      {qualified ? `${t(line.transportMode)} ${line.name}` : (line?.name ?? lineKey)}
    </Badge>
  );
}
