import type {
  UserPreferences,
  UserPreferencesChange,
} from '@freifahren/contracts/user-preferences';

import { getSessionToken } from '@/lib/session';

import { fetchJson, fetchJsonWithTimeout, HttpError } from './client';

const PATH = '/v0/preferences';

const authorized = async <T>(init: RequestInit = {}, request = fetchJson) => {
  const token = await getSessionToken();
  if (token === undefined) throw new HttpError(PATH, 401);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return request<T>(PATH, { ...init, headers });
};

export const fetchUserPreferences = () => authorized<UserPreferences>();

export const saveUserPreferences = (change: UserPreferencesChange) =>
  authorized(
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(change),
    },
    fetchJsonWithTimeout,
  );

export const deleteUserPreferences = () => authorized({ method: 'DELETE' });
