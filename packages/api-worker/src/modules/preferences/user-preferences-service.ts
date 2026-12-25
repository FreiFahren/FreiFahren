import type { UserPreferences, UserPreferencesChange } from '@freifahren/contracts/user-preferences'
import { eq } from 'drizzle-orm'

import { type UsersDbConnection, userPreferences } from '../../db/users'

const NOTHING_CHOSEN: UserPreferences = { notificationsEnabled: null }

export class UserPreferencesService {
    constructor(private readonly db: UsersDbConnection) {}

    async get(userId: string): Promise<UserPreferences> {
        const rows = await this.db
            .select({ notificationsEnabled: userPreferences.notificationsEnabled })
            .from(userPreferences)
            .where(eq(userPreferences.userId, userId))
        return rows.at(0) ?? NOTHING_CHOSEN
    }

    // Leaves settings that aren't part of the change as they are.
    async update(userId: string, change: UserPreferencesChange): Promise<void> {
        const values = { ...change, updatedAt: new Date() }
        await this.db
            .insert(userPreferences)
            .values({ userId, ...values })
            .onConflictDoUpdate({ target: userPreferences.userId, set: values })
    }

    async remove(userId: string): Promise<void> {
        await this.db.delete(userPreferences).where(eq(userPreferences.userId, userId))
    }
}
