import { sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const referenceSeed = sqliteTable('reference_seed', {
    city: text().primaryKey(),
    fingerprint: text().notNull(),
    input_fingerprint: text(),
})
