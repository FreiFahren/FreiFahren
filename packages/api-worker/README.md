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

The Stripe webhook signing secret remains an API Worker secret:

```sh
wrangler secret put STRIPE_WEBHOOK_SECRET
```
