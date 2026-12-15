import { useEffect, useSyncExternalStore } from 'react';

import { cn } from '@freifahren/ui/cn';
import { clearToasts, getToasts, subscribeToasts } from '@/lib/toast';

export function Toaster({ className }: { className: string }) {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts);

  // The toast store is a module global that outlives this route-scoped component. Drop any
  // lingering toasts when leaving the map layout so a pill fired here (e.g. the stats popup)
  // can't survive the route transition and stay painted on a non-map route like /report (FRE-653).
  useEffect(() => clearToasts, []);

  if (toasts.length === 0) return null;

  return (
    <div className={cn('pointer-events-none flex flex-col items-center gap-2', className)}>
      {toasts.map((item) => (
        <div
          key={item.id}
          role="status"
          className={cn(
            'pointer-events-auto flex w-fit max-w-full',
            // Duration must match EXIT_MS in @/lib/toast, which unmounts after the animation.
            item.leaving && 'animate-out fade-out zoom-out-95 fill-mode-forwards duration-200',
          )}
        >
          {item.content}
        </div>
      ))}
    </div>
  );
}
