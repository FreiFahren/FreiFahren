import { expect, it } from 'vitest';
import { selectInstallGuide } from '../src/lib/install-guide';

it.each([
  ['27.2', 'safari'],
  ['26.6', 'safari26'],
  ['18.7', 'safariClassic'],
])('uses Safari %s even when the iOS token is frozen', (version, guide) => {
  const ua = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/${version} Mobile/15E148 Safari/604.1`;
  expect(selectInstallGuide(ua, false)).toBe(guide);
});

it.each([
  ['iPhone OS 16_3 FxiOS/114', 'openSafari'],
  ['iPhone OS 16_4 FxiOS/113', 'openSafari'],
  ['iPhone OS 16_4 FxiOS/114', 'iosFirefox'],
  ['iPhone CriOS/158 Safari/604.1', 'iosChrome'],
  ['Android Chrome/129', 'androidLegacy'],
  ['Android Chrome/130', 'androidHome'],
  ['Android Chrome/149', 'androidHome'],
  ['Android Chrome/150', 'android'],
  ['Android SamsungBrowser/31 Chrome/150', 'samsung'],
  ['Android Firefox/161', 'firefox'],
  ['Android Chrome/158 EdgA/158', 'openChrome'],
])('selects the guide for %s', (ua, guide) => {
  expect(selectInstallGuide(ua, false)).toBe(guide);
});

it.each([
  'Android; wv) Chrome/158',
  'iPhone Instagram Safari/604.1',
  'Android Chrome/158 Instagram',
  'iPhone Safari/604.1 [FBAN/FBIOS]',
  'Android Chrome/158 FBAV/500',
  'iPad; CPU OS 18_7 like Mac OS X Safari/604.1',
  'iPad CriOS/158 Safari/604.1',
  'Macintosh Version/26.0 Safari/605.1.15',
  'Windows NT 10.0 Firefox/143',
  'Linux Chrome/158',
  'Unknown',
])('does not promote installation on %s', (ua) => {
  expect(selectInstallGuide(ua, false)).toBeNull();
});

it('skips the installation prompt inside Telegram even with a regular browser user agent', () => {
  expect(selectInstallGuide('iPhone Version/27 Safari/604.1', true)).toBeNull();
  expect(selectInstallGuide('Android Chrome/158', true)).toBeNull();
});
