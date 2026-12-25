import { i18n } from '@/lib/i18n';

export const NAMESPACE = 'statsPopUp';

i18n.addResourceBundle('en', NAMESPACE, {
  reports_one: 'report',
  reports_other: 'reports',
  todayInCity: 'today in {{city}}',
  week: 'in the last 7 days',
});

i18n.addResourceBundle('de', NAMESPACE, {
  reports_one: 'Meldung',
  reports_other: 'Meldungen',
  todayInCity: 'heute in {{city}}',
  week: 'in den letzten 7 Tagen',
});
