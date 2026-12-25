import { z } from 'zod'

// The API's `/preferences` routes: settings a signed-in rider keeps on their account, in every city.
export const userPreferencesChangeSchema = z
    .object({ notificationsEnabled: z.boolean() })
    .partial()
    .strict()
    .refine((change) => Object.keys(change).length > 0, 'Nothing to change')

export type UserPreferencesChange = z.infer<typeof userPreferencesChangeSchema>

// Null means the rider never chose.
export type UserPreferences = { notificationsEnabled: boolean | null }
