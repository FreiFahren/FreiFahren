import { DurableObject } from 'cloudflare:workers'
import {
    type AcceptedReportNotification,
    acceptedReportNotificationSchema,
} from '@freifahren/contracts/report-notifications'

type Report = AcceptedReportNotification['report']

export type StoredReport = Report & { received: number }

type Limits = {
    // An older report is never announced.
    maxReportAgeMs: number
    // How long a report is remembered, so one that is announced twice is still sent once.
    retentionMs: number
}

export class ReportStore<State extends { city: string }> {
    constructor(
        private sql: SqlStorage,
        private limits: Limits
    ) {
        sql.exec(
            `CREATE TABLE IF NOT EXISTS delivery_state (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)`
        )
        sql.exec(`CREATE TABLE IF NOT EXISTS reports (
            id INTEGER PRIMARY KEY, payload TEXT NOT NULL, received INTEGER NOT NULL,
            observed INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
        )`)
        sql.exec('CREATE INDEX IF NOT EXISTS reports_received ON reports(received)')
        sql.exec('CREATE INDEX IF NOT EXISTS reports_status_observed ON reports(status, observed)')
    }

    state(): State | null {
        const row = this.sql.exec<{ value: string }>('SELECT value FROM delivery_state WHERE id = 1').toArray()[0]
        return row ? JSON.parse(row.value) : null
    }

    save(state: State): void {
        this.sql.exec('INSERT OR REPLACE INTO delivery_state (id, value) VALUES (1, ?)', JSON.stringify(state))
    }

    add(report: Report, now: number): void {
        this.sql.exec(
            'INSERT OR IGNORE INTO reports (id, payload, received, observed) VALUES (?, ?, ?, ?)',
            report.reportId,
            JSON.stringify(report),
            now,
            Date.parse(report.timestamp)
        )
    }

    pending(): boolean {
        return this.sql.exec("SELECT id FROM reports WHERE status = 'pending' LIMIT 1").toArray().length > 0
    }

    all(): StoredReport[] {
        return this.read('')
    }

    // Reports that arrive from here on wait for the next batch.
    freeze(): StoredReport[] {
        this.sql.exec("UPDATE reports SET status = 'batched' WHERE status = 'pending'")
        return this.batchReports()
    }

    batchReports(): StoredReport[] {
        return this.read("WHERE status = 'batched'")
    }

    finish(status: 'sent' | 'expired' | 'failed'): void {
        this.sql.exec("UPDATE reports SET status = ? WHERE status = 'batched'", status)
    }

    prune(now: number): void {
        this.sql.exec(
            "UPDATE reports SET status = 'expired' WHERE status = 'pending' AND observed <= ?",
            now - this.limits.maxReportAgeMs
        )
        this.sql.exec("DELETE FROM reports WHERE received <= ? AND status != 'batched'", now - this.limits.retentionMs)
    }

    clear(): void {
        this.sql.exec('DELETE FROM reports')
        this.sql.exec('DELETE FROM delivery_state')
    }

    cleanupDue(): number | null {
        const row = this.sql.exec<{ received: number | null }>('SELECT min(received) AS received FROM reports').one()
        return row.received === null ? null : row.received + this.limits.retentionMs
    }

    private read(where: string): StoredReport[] {
        return this.sql
            .exec<{ payload: string; received: number }>(
                `SELECT payload, received FROM reports ${where} ORDER BY observed, id`
            )
            .toArray()
            .map(({ payload, received }) => ({ ...JSON.parse(payload), received }))
    }
}

// Announces accepted reports on one channel, with one object per city. It stores each report before
// anything is sent and wakes itself by alarm, so a crash or a slow channel loses nothing. A channel
// only decides who hears about a report, when, and in what words.
export abstract class ReportDelivery<Env, State extends { city: string }> extends DurableObject<Env> {
    protected readonly store: ReportStore<State>

    constructor(
        ctx: DurableObjectState,
        env: Env,
        private readonly limits: Limits
    ) {
        super(ctx, env)
        this.store = new ReportStore(ctx.storage.sql, limits)
    }

    protected abstract accepts(input: AcceptedReportNotification): boolean

    protected abstract initialState(city: string, now: number): State

    // Sends what is due. Handles its own failures: a throw makes the runtime run the alarm again.
    protected abstract deliver(state: State, now: number): Promise<void>

    // When to deliver next, or null while nothing waits.
    protected abstract nextDelivery(state: State, now: number): number | null | Promise<number | null>

    async accept(input: AcceptedReportNotification): Promise<void> {
        const parsed = acceptedReportNotificationSchema.parse(input)
        if (!this.accepts(parsed)) return
        const { city, report } = parsed
        const now = Date.now()
        if (Date.parse(report.timestamp) <= now - this.limits.maxReportAgeMs) return
        const state = this.store.state() ?? this.initialState(city, now)
        if (state.city !== city) throw new Error('City does not match delivery coordinator')
        this.store.prune(now)
        this.store.add(report, now)
        this.store.save(state)
        await this.schedule()
    }

    async alarm(): Promise<void> {
        const now = Date.now()
        this.store.prune(now)
        const state = this.store.state()
        if (state === null) return
        await this.deliver(state, now)
        await this.schedule()
    }

    private async schedule(): Promise<void> {
        const state = this.store.state()
        if (state === null) return
        const now = Date.now()
        const due = (await this.nextDelivery(state, now)) ?? this.store.cleanupDue()
        if (due === null) await this.ctx.storage.deleteAlarm()
        else await this.ctx.storage.setAlarm(Math.max(now + 1, due))
    }

    protected async stop(): Promise<void> {
        this.store.clear()
        await this.ctx.storage.deleteAlarm()
    }
}
