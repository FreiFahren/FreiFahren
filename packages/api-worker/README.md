# Freifahren API (`api-worker`) — Hono + Drizzle on Cloudflare Workers

## .env

Copy [`.env.example`](./.env.example) to `.env` for local development; each variable is documented there.

## Local development

The API runs as a Cloudflare Worker backed by **D1** (SQLite) — everywhere. The worker, the seed
CLI, and the Vitest suite all talk to a real D1 binding; there is no libsql (or other SQLite engine)
in the loop. The seed pipeline that runs in tests is the exact same `seedBaseData` that the CLI runs
against local/production D1, so tests build identical data on the production engine.

```sh
bun install
bun run test                               # Vitest on the Workers runtime; migrates + seeds a test D1
```

To serve the worker locally with data:

```sh
bun run seed --city berlin   # applies migrations + seeds the local D1 in .wrangler/state (via getPlatformProxy)
bun run dev                  # wrangler dev on that local D1 → http://localhost:8787
```

The seed runs the shared pipeline directly against the local Miniflare D1 (obtained through
`getPlatformProxy`); pass `--remote` to also copy the reference tables into the production D1.
Because Miniflare/workerd and `getPlatformProxy` only run under Node, the seed CLI runs under `tsx`
(the `seed` script does this for you) rather than Bun.

Signed-in routes (`requireSession` in `modules/auth`) call the private auth-worker (in
FreiFahren/internal) over the `AUTH` service binding; without it, those routes answer 503.

Put local secrets/vars in `.dev.vars` (see `.dev.vars.example`).

## DB Migrations

Each city has its own isolated D1 database (see the `CITY_DATABASES` registry in
`packages/cities`), and they all share the same `drizzle/` migrations. The migrate commands resolve
each city's binding from the registry — no binding is hard-coded. With no `--city`, they fan out
over every provisioned city so all databases stay on one schema; pass `--city <slug>` to target one.

After altering the schema, generate a migration and apply it:

```sh
bun run db:generate                          # generate the SQLite migration (offline)

# Every provisioned city (keeps all databases on one schema):
bun run db:migrate                           # apply to all cities' local D1
bun run db:migrate:remote                    # apply to all cities' remote (production) D1

# A single city, e.g. Leipzig:
bun run db:migrate --city leipzig            # local
bun run db:migrate:remote --city leipzig     # remote
```

Applying migrations is idempotent: wrangler tracks applied migrations in each database's
`d1_migrations` ledger, so re-running is a no-op. `bun run seed` applies migrations through the same
helper before loading reference data, and the deploy workflow runs `db:migrate:remote` across every
city in `CITY_DATABASES` (with a drift guard that fails if the databases land on different heads).

The production deploy fingerprints the committed seed inputs once for all cities. Each city checks that
fingerprint together with its live transit schema before building the local seed. When either changes,
the deploy rebuilds locally and compares the generated SQL and transit schema to the last successful import.
If the output still matches, it updates only the input fingerprint. A failed import leaves the previous
fingerprints in place. Manual runs rebuild locally and still skip unchanged imports.
To repair manually changed reference rows, run `bun run seed --city berlin --remote --force` with the target city.

## DB Access / Drizzle Studio

`bun run db:studio` opens Drizzle Studio against the remote D1 over the Cloudflare API (set
`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_API_TOKEN`). For quick queries,
use `bunx wrangler d1 execute DB --local|--remote --command "..."`.

## Report intake

The public API validates and normalizes reports, then sends them to the separately deployed private
`report-gate` Worker through its public-intake Service Binding entrypoint. The gate owns persistence
and abuse controls; the Telegram Worker uses a separate trusted entrypoint with no shared password.
Per-city public intake and Telegram forwarding switches live in `@freifahren/cities`. Locally,
`just dev` runs the API without report-gate and with `REPORT_GATE_MODE=preview-open`, which stores
reports directly, unscored, as pull request previews do.

## Push notifications

The web app subscribes through `/v0/notifications`; each city's subscriptions live in its own
database. Every accepted report is announced through `ReportNotificationsService`, which sends push
for every report and Telegram for reports that did not come from Telegram.

A device gets notifications for 30 minutes after the app was closed, and none while it is open. The
first report is pushed at once. The next pushes wait 5, 10 and 10 minutes, and each covers every
report made since the last one. A device gets at most 4 pushes until the app is opened again, and the
fourth says it is the last. Reports made before the app was closed are left out, so nobody is told
about their own.

Each city has a `PushDelivery` Durable Object. It stores a report before anything is sent and wakes
itself when a device is due, so a crash loses nothing. Storing, deduplicating and waking are shared
with the Telegram Worker's `CityDelivery` through `ReportDelivery` in `@freifahren/worker-kit`; who is
told, when, and in what words is up to each channel. The limits live on the subscription row. A failed
push is tried again after 5 minutes and doesn't use one up. After a crash in the middle of sending, up
to 90 devices can get the same push twice, which replaces the first on the phone.

One `PushTokens` object for all cities signs the token that identifies us to each push service and
reuses it for six hours, as Apple asks for a new one at most once per hour.

A message names the place in its title and says when the report was made, not when it was sent.

Subscribing needs no account and is limited to 30 a minute per IP address in each Cloudflare location
(`PUSH_SUBSCRIPTION_LIMIT`). Subscriptions not seen for 30 minutes are deleted with the next delivery
or by the nightly cleanup. Each delivery is counted in PostHog as `push_notifications_sent`, without
any device identity.

Without `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` the feature is off. Deleting one is also how to stop
all pushes at once: the feature flag only hides the setting from riders who don't have it on.
Generate one pair and keep it: replacing it invalidates every subscription until its owner opens the
app again.

```sh
bun run vapid:generate
wrangler secret put VAPID_PUBLIC_KEY
wrangler secret put VAPID_PRIVATE_KEY
```

## User preferences

What a signed-in rider chose for their account is one row in `user_preferences`, with one nullable
column per setting; null means they never chose. It lives in its own database (`USERS_DB`, see
`src/db/users`), as it holds in every city and the auth worker only knows who someone is. `GET`,
`PATCH` and `DELETE /v0/preferences` require a session, and signing out leaves the row.

To add a setting, add a column to `src/db/users/schema.ts`, run `bun run db:generate:users`, and add
it to `@freifahren/contracts/user-preferences` and to `UserPreferencesService.get`. `db:migrate` covers
this database too, and `--users` limits it to this one.

For notifications the row only says whether the rider wants them. It holds no endpoint, keys or other
device data, and nothing links a user to a push subscription. The device still has to subscribe
itself; iOS only allows that from a tap.

The auth worker has no deletion hook into this API, so the app deletes the row before the account, and
keeps the account if that fails, so the rider can try again.

The Stripe webhook signing secret remains an API Worker secret:

```sh
wrangler secret put STRIPE_WEBHOOK_SECRET
```
