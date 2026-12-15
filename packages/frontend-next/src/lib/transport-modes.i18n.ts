import { i18n } from '@/lib/i18n';

export const MODE_NAMESPACE = 'transportModes';

i18n.addResourceBundle('en', MODE_NAMESPACE, {
  subway: 'U-Bahn',
  s_bahn: 'S-Bahn',
  stadtbahn: 'Stadtbahn',
  tram: 'Tram',
  bus: 'Bus',
  train: 'Train',
});

i18n.addResourceBundle('de', MODE_NAMESPACE, {
  subway: 'U-Bahn',
  s_bahn: 'S-Bahn',
  stadtbahn: 'Stadtbahn',
  tram: 'Tram',
  bus: 'Bus',
  train: 'Zug',
});
