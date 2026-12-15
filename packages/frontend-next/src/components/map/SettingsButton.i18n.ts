import { i18n } from '@/lib/i18n';

export const NAMESPACE = 'settings';

i18n.addResourceBundle('en', NAMESPACE, {
  title: 'Settings',
  open: 'Open settings',
  openFiltered: 'Open settings, line filter active',
  close: 'Close',
  // hub menu
  contact: 'Contact us',
  feedback: 'Send feedback',
  merch: 'Merch',
  contribute: 'Contribute',
  follow: 'Follow',
  // legal
  association: 'Mission',
  imprint: 'Imprint',
  privacy: 'Privacy',
  terms: 'Terms of Use',
  analytics: 'Analytics',
  ticketReminder: 'FreiFahren does not replace a ticket. A valid ticket is always required.',
});

i18n.addResourceBundle('de', NAMESPACE, {
  title: 'Einstellungen',
  open: 'Einstellungen öffnen',
  openFiltered: 'Einstellungen öffnen, Linienfilter aktiv',
  close: 'Schließen',
  // hub menu
  contact: 'Kontaktiere uns',
  feedback: 'Feedback geben',
  merch: 'Merch',
  contribute: 'Beitrag leisten',
  follow: 'Folgen',
  // legal
  association: 'Mission',
  imprint: 'Impressum',
  privacy: 'Datenschutz',
  terms: 'Nutzungsbedingungen',
  analytics: 'Analyse',
  ticketReminder:
    'FreiFahren ersetzt keinen Fahrschein. Ein gültiges Ticket ist immer erforderlich.',
});
