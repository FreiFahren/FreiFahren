export function selectInstallGuide(ua: string, inAppBrowser: boolean) {
  if (inAppBrowser || /iPad|Macintosh|; wv\)|Instagram|FBAV|FBAN/i.test(ua)) return null;
  if (/iPhone|iPod/.test(ua)) {
    if (/EdgiOS|OPiOS/.test(ua)) return 'openSafari';
    const firefox = ua.match(/FxiOS\/(\d+)/);
    if (firefox) {
      const os = ua.match(/(?:iPhone|CPU) OS (\d+)[_.](\d+)/);
      if (Number(firefox[1]) < 114 || (os && Number(os[1]) * 100 + Number(os[2]) < 1604))
        return 'openSafari';
      return 'iosFirefox';
    }
    if (/CriOS/.test(ua)) return 'iosChrome';
    // Safari can freeze the OS token. Version/ still distinguishes its toolbar layouts.
    const version = Number(ua.match(/Version\/(\d+)/)?.[1]);
    if (version < 26) return 'safariClassic';
    return version === 26 ? 'safari26' : 'safari';
  }
  if (/Android/.test(ua)) {
    if (/EdgA|OPR/.test(ua)) return 'openChrome';
    if (/SamsungBrowser/.test(ua)) return 'samsung';
    if (/Firefox/.test(ua)) return 'firefox';
    const chrome = Number(ua.match(/Chrome\/(\d+)/)?.[1]);
    if (!chrome) return 'openChrome';
    // Older builds could show either label during the universal install rollout.
    if (chrome < 130) return 'androidLegacy';
    return chrome < 150 ? 'androidHome' : 'android';
  }
  return null;
}
