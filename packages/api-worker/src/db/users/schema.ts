import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// What a rider chose for their account, one nullable column per setting. Null means they never chose.
// Data that belongs to a device, such as push subscriptions, or to one feature does not go here.
export const userPreferences = sqliteTable('user_preferences', {
    userId: text().primaryKey(),
    notificationsEnabled: integer({ mode: 'boolean' }),
    updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
})
