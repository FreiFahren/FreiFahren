import type { Config } from 'drizzle-kit'

// The database for account data, see src/db/users.
export default {
    schema: './src/db/users/schema.ts',
    out: './src/db/users/migrations',
    dialect: 'sqlite',
    casing: 'snake_case',
} satisfies Config
