import { useEffect, useSyncExternalStore } from 'react';

import type { LineType } from '@/api/transit';
import { setSuperProperties, track } from '@/lib/analytics';
import { safeLocalStorage } from '@/lib/safe-storage';

// Which transit layer the map shows: risk-colored segments ('RISK') or plain line colors
// ('LINES'). Shared between the toggle button (mounted in the map route) and the layer (nested
// inside the lazily-loaded map), so it lives in a tiny module store rather than React context —
// no provider, no prop-drilling across the lazy boundary. Defaults to 'RISK' and persists the
// user's choice under the `defaultLayer` key.
type Layer = 'RISK' | 'LINES';

const STORAGE_KEY = 'defaultLayer';
const DEFAULT_LAYER: Layer = 'RISK';

function readInitial(): Layer {
  return safeLocalStorage.getItem(STORAGE_KEY) === 'LINES' ? 'LINES' : DEFAULT_LAYER;
}

let layer = readInitial();
// ponytail: visibility resets on reload; persist per city if it becomes a saved preference.
let hiddenTypes: ReadonlySet<LineType> = new Set();
const listeners = new Set<() => void>();

function setLayer(next: Layer) {
  if (next === layer) return;
  layer = next;
  safeLocalStorage.setItem(STORAGE_KEY, next);
  track('risk_layer_toggled', { to: next });
  setSuperProperties({ map_layer: next });
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHiddenLineTypes() {
  return useSyncExternalStore(subscribe, () => hiddenTypes);
}

export function setLineTypeVisible(type: LineType, visible: boolean) {
  const next = new Set(hiddenTypes);
  if (visible) next.delete(type);
  else next.add(type);
  hiddenTypes = next;
  for (const listener of listeners) listener();
}

export function useRiskLayer(): { visible: boolean; toggle: () => void } {
  const current = useSyncExternalStore(subscribe, () => layer);
  // Stamp the current layer as a super property once PostHog is initialized (it isn't yet at module
  // load), so events fired before any toggle — pageviews, reports — still carry the default state.
  useEffect(() => {
    setSuperProperties({ map_layer: current });
  }, [current]);
  return {
    visible: current === 'RISK',
    toggle: () => setLayer(layer === 'RISK' ? 'LINES' : 'RISK'),
  };
}
