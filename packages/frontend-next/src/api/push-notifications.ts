import type {
  PushPresenceInput,
  PushPublicKey,
  PushSubscriptionInput,
  PushUnsubscribeInput,
} from '@freifahren/contracts/push-notifications';

import { fetchJsonWithTimeout } from './client';

const PATH = '/v0/notifications';

const post = (path: string, body: object, keepalive = false) =>
  fetchJsonWithTimeout(`${PATH}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive,
  });

export const fetchPushPublicKey = () => fetchJsonWithTimeout<PushPublicKey>(`${PATH}/public-key`);

export const savePushSubscription = (subscription: PushSubscriptionInput) =>
  post('/subscription', subscription);

export const deletePushSubscription = (
  endpoint: PushUnsubscribeInput['endpoint'],
  keepalive = false,
) =>
  fetchJsonWithTimeout(`${PATH}/subscription`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
    keepalive,
  });

// `keepalive` lets the request finish while the app is being closed.
export const reportPushPresence = (presence: PushPresenceInput, keepalive = false) =>
  post('/presence', presence, keepalive);

// Answers once the message is on its way, three seconds later.
export const requestTestNotification = (subscription: PushSubscriptionInput) =>
  post('/test', subscription);
