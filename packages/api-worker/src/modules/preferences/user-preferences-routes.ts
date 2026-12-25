import { userPreferencesChangeSchema } from '@freifahren/contracts/user-preferences'
import type { Context } from 'hono'

import type { Env } from '../../app-env'
import { AppError } from '../../common/errors'
import { defineRoute } from '../../common/router'
import { createUsersDb } from '../../db/users'
import { requireSession } from '../auth'

import { UserPreferencesService } from './user-preferences-service'

const preferencesService = (c: Context<Env>): UserPreferencesService => {
    if (c.env.USERS_DB === undefined) {
        throw new AppError({
            message: 'Preferences are unavailable',
            statusCode: 503,
            internalCode: 'PREFERENCES_UNAVAILABLE',
        })
    }
    return new UserPreferencesService(createUsersDb(c.env.USERS_DB))
}

export const getUserPreferences = defineRoute<Env>()({
    method: 'get',
    path: '/',
    handler: async (c) => {
        const { user } = await requireSession(c)
        return c.json(await preferencesService(c).get(user.id))
    },
})

export const patchUserPreferences = defineRoute<Env>()({
    method: 'patch',
    path: '/',
    schemas: { json: userPreferencesChangeSchema },
    handler: async (c) => {
        const { user } = await requireSession(c)
        await preferencesService(c).update(user.id, c.req.valid('json'))
        return c.json({ ok: true })
    },
})

export const deleteUserPreferences = defineRoute<Env>()({
    method: 'delete',
    path: '/',
    handler: async (c) => {
        const { user } = await requireSession(c)
        await preferencesService(c).remove(user.id)
        return c.json({ ok: true })
    },
})
