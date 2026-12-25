import { i18n } from '@/lib/i18n';

export const NAMESPACE = 'notificationSettings';

i18n.addResourceBundle('en', NAMESPACE, {
  title: 'Notifications',
  close: 'Close',
  on: 'On',
  off: 'Off',
  toggle: 'Notify me about new reports',
  explanation: 'For up to 30 minutes after you close the app, for {{city}}.',
  install: 'Install FreiFahren on your Home Screen to turn on notifications.',
  installButton: 'Install app',
  unsupported: 'This browser cannot show notifications.',
  blocked:
    'Notifications are blocked for FreiFahren. Allow them in your browser or system settings.',
  enableFailed: 'Notifications could not be turned on. Please try again.',
  disableFailed: 'Notifications could not be turned off. Please try again.',
  disableRetry: 'Try again',
  saveFailed: 'Notifications may not reach you right now. We’ll try again when you’re online.',
  test: 'Send test message',
  testPending: 'Arrives in 3 seconds…',
  testSent: 'Test message sent.',
  testFailed: 'The test message could not be sent. Please try again.',
  accountRestore: 'Notifications are on for your account. Tap to turn them on for this device.',
  signInToKeep: 'Sign in to keep this setting after reinstalling.',
});

i18n.addResourceBundle('de', NAMESPACE, {
  title: 'Benachrichtigungen',
  close: 'Schließen',
  on: 'An',
  off: 'Aus',
  toggle: 'Bei neuen Meldungen benachrichtigen',
  explanation: 'Bis 30 Minuten nach dem Schließen der App, für {{city}}.',
  install:
    'Installiere FreiFahren auf deinem Home-Bildschirm, um Benachrichtigungen einzuschalten.',
  installButton: 'App installieren',
  unsupported: 'Dieser Browser kann keine Benachrichtigungen anzeigen.',
  blocked:
    'Benachrichtigungen sind für FreiFahren blockiert. Erlaube sie in deinen Browser- oder Systemeinstellungen.',
  enableFailed:
    'Benachrichtigungen konnten nicht eingeschaltet werden. Bitte versuche es noch einmal.',
  disableFailed:
    'Benachrichtigungen konnten nicht ausgeschaltet werden. Bitte versuche es noch einmal.',
  disableRetry: 'Erneut versuchen',
  saveFailed:
    'Benachrichtigungen erreichen dich gerade eventuell nicht. Wir versuchen es erneut, sobald du online bist.',
  test: 'Testnachricht senden',
  testPending: 'Kommt in 3 Sekunden…',
  testSent: 'Testnachricht gesendet.',
  testFailed: 'Die Testnachricht konnte nicht gesendet werden. Bitte versuche es noch einmal.',
  accountRestore:
    'Auf deinem Konto sind Benachrichtigungen an. Tippe, um sie auf diesem Gerät einzuschalten.',
  signInToKeep: 'Melde dich an, damit die Einstellung nach einer Neuinstallation erhalten bleibt.',
});
