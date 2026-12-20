import { i18n } from '@/lib/i18n';

export const NAMESPACE = 'centerOnUser';

i18n.addResourceBundle('en', NAMESPACE, {
  share: 'Share your location and center the map',
  center: 'Center map on your location',
});

i18n.addResourceBundle('de', NAMESPACE, {
  share: 'Standort teilen und Karte zentrieren',
  center: 'Karte auf deinen Standort zentrieren',
});
