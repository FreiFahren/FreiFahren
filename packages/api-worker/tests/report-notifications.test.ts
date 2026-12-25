import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import type { AcceptedReportNotification } from '@freifahren/contracts/report-notifications'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ReportNotificationsEntrypoint } from '../src/modules/notifications/report-notifications-entrypoint'
import { resetTestEnv, setTestEnv, testEnv } from './test-utils'

let telegram: AcceptedReportNotification[] = []

const accepted = (source: AcceptedReportNotification['report']['source']): AcceptedReportNotification => ({
    city: 'berlin',
    report: {
        reportId: 1,
        stationId: 'station',
        lineId: null,
        directionId: null,
        timestamp: new Date().toISOString(),
        source,
    },
})

const announce = async (input: AcceptedReportNotification) => {
    const ctx = createExecutionContext()
    await new ReportNotificationsEntrypoint(ctx, testEnv()).reportAccepted(input)
    await waitOnExecutionContext(ctx)
}

beforeEach(() => {
    telegram = []
    setTestEnv({
        TELEGRAM_NOTIFICATIONS: {
            reportAccepted: async (input) => {
                telegram.push(input)
            },
        },
    })
})

afterEach(resetTestEnv)

describe('report notifications', () => {
    it.each(['web_app', 'mini_app', 'mobile_app'] as const)('announces %s reports to telegram', async (source) => {
        const input = accepted(source)
        await announce(input)
        expect(telegram).toEqual([input])
    })

    it('does not send a report from telegram back to telegram', async () => {
        await announce(accepted('telegram'))
        expect(telegram).toHaveLength(0)
    })

    it('keeps preview reports out of telegram', async () => {
        setTestEnv({ REPORT_GATE_MODE: 'preview-open' })
        await announce(accepted('web_app'))
        expect(telegram).toHaveLength(0)
    })

    it.each([
        undefined,
        {
            reportAccepted: async () => {
                throw new Error('Telegram unavailable')
            },
        },
    ])('does not fail the caller when telegram is unavailable', async (binding) => {
        setTestEnv({ TELEGRAM_NOTIFICATIONS: binding })
        await expect(announce(accepted('web_app'))).resolves.toBeUndefined()
    })

    it('rejects an invalid report', async () => {
        await expect(announce({ ...accepted('web_app'), city: '' })).rejects.toThrow()
    })
})
