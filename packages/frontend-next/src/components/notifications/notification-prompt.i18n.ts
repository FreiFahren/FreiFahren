import { i18n } from '@/lib/i18n';

export const NAMESPACE = 'notificationPrompt';

i18n.addResourceBundle('en', NAMESPACE, {
  title: 'Want to get notified?',
  text: 'For 30 minutes after you close the app, we send you new reports from {{city}}.',
  enable: 'Turn on',
  enabling: 'Turning on…',
  dismiss: "Don't ask again",
  enabled: 'Notifications are on.',
});

i18n.addResourceBundle('de', NAMESPACE, {
  title: 'Willst du benachrichtigt werden?',
  text: 'Nachdem du die App geschlossen hast, schicken wir dir 30 Minuten lang neue Meldungen aus {{city}}.',
  enable: 'Einschalten',
  enabling: 'Wird eingeschaltet…',
  dismiss: 'Nicht mehr fragen',
  enabled: 'Benachrichtigungen sind an.',
});
