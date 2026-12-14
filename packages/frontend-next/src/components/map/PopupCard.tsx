import * as React from 'react';

import { Backdrop } from '@freifahren/ui/backdrop';
import { Card } from '@freifahren/ui/card';
import { cn } from '@freifahren/ui/cn';

type PopupCardProps = {
  /**
   * When provided, the card is dismissible: a backdrop is rendered that dims and blocks the map
   * behind the card and closes it on click. Omit it for a non-modal prompt that lets users keep
   * interacting with the map (no backdrop, no implicit dismiss).
   */
  onClose?: () => void;
  closeLabel?: string;
  cardClassName?: string;
  children: React.ReactNode;
};

export function PopupCard({ onClose, closeLabel, cardClassName, children }: PopupCardProps) {
  return (
    <>
      {onClose && (
        <Backdrop
          aria-label={closeLabel}
          onClose={onClose}
          // z-40 lifts the backdrop above the map controls (z-20), the search bar (z-30) and the
          // toasts (z-25) so it dims and blocks all of them, not just the map.
          className="sheet-backdrop animate-in fade-in z-40 duration-100"
        />
      )}
      <div className="pointer-events-none fixed inset-x-0 bottom-(--keyboard-inset) z-40 flex justify-center pt-3 transition-[bottom] duration-200 ease-out">
        <Card
          className={cn(
            'pb-safe-4 animate-in slide-in-from-bottom-2 fade-in pointer-events-auto max-h-[calc(var(--viewport-height)-var(--keyboard-inset)-env(safe-area-inset-top)-0.75rem)] w-full gap-1 overflow-y-auto rounded-t-xl rounded-b-none pt-3 duration-100 ease-out sm:max-w-md',
            cardClassName,
          )}
        >
          {children}
        </Card>
      </div>
    </>
  );
}
