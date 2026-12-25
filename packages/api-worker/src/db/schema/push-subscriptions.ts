import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const pushSubscriptions = sqliteTable(
    'push_subscriptions',
    {
        endpoint: text().primaryKey(),
        p256dh: text().notNull(),
        auth: text().notNull(),
        language: text({ enum: ['de', 'en'] }).notNull(),
        // When the app last reported in, and whether it was open then.
        lastSeenAt: integer({ mode: 'timestamp_ms' }).notNull(),
        appOpen: integer({ mode: 'boolean' }).notNull(),
        stateAt: integer({ mode: 'timestamp_ms' }).notNull(),
        // The rest is reset whenever the app is opened. The last attempt, also when it failed.
        lastPushAt: integer({ mode: 'timestamp_ms' }),
        pushesThisSession: integer().notNull().default(0),
        // Reports accepted before this are in a push the device already got.
        coveredUntil: integer({ mode: 'timestamp_ms' }),
    },
    (table) => [index('push_subscriptions_last_seen_at_idx').on(table.lastSeenAt)]
)
