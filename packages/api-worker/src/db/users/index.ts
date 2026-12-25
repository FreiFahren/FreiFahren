import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'

import { userPreferences } from './schema'

// Data about accounts, which belongs to no city. The city databases stay free of it.
export const USERS_DATABASE = {
    dbName: 'api-worker-db-users-eu',
    dbBinding: 'USERS_DB',
    migrationsDir: 'src/db/users/migrations',
} as const

const schema = { userPreferences }

export type UsersDbConnection = DrizzleD1Database<typeof schema>

export const createUsersDb = (d1: D1Database): UsersDbConnection => drizzle(d1, { schema, casing: 'snake_case' })

export { userPreferences }
