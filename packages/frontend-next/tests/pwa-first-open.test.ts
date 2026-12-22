// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const capture = vi.fn();
const optedOut = vi.fn(() => false);
vi.mock('@/lib/posthog-client', () => ({
  enqueuePostHog: (op: (client: unknown) => void) =>
    op({
      capture,
      has_opted_out_capturing: optedOut,
      set_config: vi.fn(),
      opt_in_capturing: vi.fn(),
      register: vi.fn(),
      reset: vi.fn(),
    }),
  registerPostHogRuntimeContext: vi.fn(),
  syncPostHogFlagAccount: vi.fn(),
  PERSISTENT_PERSISTENCE: 'cookie',
}));

const firstOpens = () =>
  capture.mock.calls.filter(([event]) => event === 'pwa_install_first_opened');

beforeEach(() => {
  vi.stubGlobal('__CAPACITOR__', false);
  vi.stubGlobal('navigator', { userAgent: 'Android Chrome/150' });
  const media = window.matchMedia('(display-mode: standalone)');
  vi.spyOn(media, 'matches', 'get').mockReturnValue(true);
  vi.spyOn(window, 'matchMedia').mockReturnValue(media);
  localStorage.setItem(
    'analyticsConsent',
    JSON.stringify({ choice: 'granted', decidedAt: new Date().toISOString() }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
  localStorage.clear();
});

it.each(['Android', 'iOS'])(
  'records the first %s open once and both standalone launches',
  async (os) => {
    if (os === 'iOS') {
      vi.stubGlobal('navigator', { userAgent: 'iPhone', standalone: true });
      vi.mocked(window.matchMedia).mockRestore();
    }
    await import('@/lib/install');
    vi.resetModules();
    await import('@/lib/install');
    expect(firstOpens()).toHaveLength(1);
    expect(firstOpens()[0][1]).toEqual({ pwa_os: os });
    expect(
      capture.mock.calls.filter(([event]) => event === 'pwa_install_standalone_launched'),
    ).toHaveLength(2);
  },
);

it('waits for consent in the open PWA and clears the marker on withdrawal', async () => {
  localStorage.clear();
  await import('@/lib/install');
  const { setConsent } = await import('@/lib/consent');
  expect(firstOpens()).toHaveLength(0);
  setConsent('denied');
  expect(localStorage.getItem('pwaFirstOpenedAt')).toBeNull();
  setConsent('granted');
  expect(firstOpens()).toHaveLength(1);
  expect(localStorage.getItem('pwaFirstOpenedAt')).toBeTruthy();
  setConsent('denied');
  expect(localStorage.getItem('pwaFirstOpenedAt')).toBeNull();
});

it.each(['browser', 'desktop', 'native', 'opt-out', 'blocked storage'])(
  'skips first open for %s',
  async (mode) => {
    if (mode === 'browser') vi.mocked(window.matchMedia).mockRestore();
    if (mode === 'desktop') vi.stubGlobal('navigator', { userAgent: 'Macintosh Safari/605' });
    if (mode === 'native') vi.stubGlobal('__CAPACITOR__', true);
    if (mode === 'opt-out') optedOut.mockReturnValueOnce(true);
    if (mode === 'blocked storage')
      vi.spyOn((await import('@/lib/safe-storage')).safeLocalStorage, 'setItem').mockReturnValue(
        false,
      );
    await import('@/lib/install');
    expect(firstOpens()).toHaveLength(0);
    expect(localStorage.getItem('pwaFirstOpenedAt')).toBeNull();
  },
);
