import { TRANSPORT_MODES, type TransportMode } from '@freifahren/cities';
import { useEffect, useSyncExternalStore } from 'react';

import { setSuperProperties, track } from '@/lib/analytics';
import { currentCity } from '@/lib/city';
import { safeLocalStorage } from '@/lib/safe-storage';

// Which transit layer the map shows: risk-colored segments ('RISK') or plain line colors
// ('LINES'). Shared between the toggle button (mounted in the map route) and the layer (nested
// inside the lazily-loaded map), so it lives in a tiny module store rather than React context —
// no provider, no prop-drilling across the lazy boundary. Defaults to 'RISK' and persists the
// user's choice under the `defaultLayer` key.
type Layer = 'RISK' | 'LINES';

const STORAGE_KEY = 'defaultLayer';
const FILTER_KEY = `freifahren.hiddenLineGroups.${currentCity.slug}`;
const DEFAULT_LAYER: Layer = 'RISK';

function readInitial(): Layer {
  return safeLocalStorage.getItem(STORAGE_KEY) === 'LINES' ? 'LINES' : DEFAULT_LAYER;
}

function readHiddenGroups(): ReadonlySet<TransportMode> {
  const stored = safeLocalStorage.getItem(FILTER_KEY);
  if (!stored) return new Set();
  try {
    const groups: unknown = JSON.parse(stored);
    if (Array.isArray(groups)) {
      return new Set(TRANSPORT_MODES.filter((mode) => groups.includes(mode)));
    }
  } catch {
    // Ignore malformed preferences.
  }
  return new Set();
}

function saveHiddenGroups(next: ReadonlySet<TransportMode>) {
  hiddenGroups = next;
  if (next.size) safeLocalStorage.setItem(FILTER_KEY, JSON.stringify([...next]));
  else safeLocalStorage.removeItem(FILTER_KEY);
}

let layer = readInitial();
let hiddenGroups = readHiddenGroups();
const listeners = new Set<() => void>();

function setLayer(next: Layer) {
  if (next === layer) return;
  layer = next;
  safeLocalStorage.setItem(STORAGE_KEY, next);
  track('risk_layer_toggled', { to: next });
  setSuperProperties({ map_layer: next });
  notify();
}

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHiddenLineGroups() {
  return useSyncExternalStore(subscribe, () => hiddenGroups);
}

export function setLineGroupVisible(group: TransportMode, visible: boolean) {
  const wasVisible = !hiddenGroups.has(group);
  if (visible === wasVisible) return;
  const next = new Set(hiddenGroups);
  if (visible) next.delete(group);
  else next.add(group);
  saveHiddenGroups(next);
  track('line_filter_changed', { group, visible, hidden_count: next.size });
  notify();
}

export function resetLineFilter() {
  if (!hiddenGroups.size) return;
  track('line_filter_reset', { hidden_count: hiddenGroups.size });
  saveHiddenGroups(new Set());
  notify();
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
