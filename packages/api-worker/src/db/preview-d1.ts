import { setTimeout as delay } from 'node:timers/promises'

type Database = { name: string; uuid: string }

export const requestD1 = async <T>(path: string, method = 'GET', body?: object): Promise<T> => {
    const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env
    if (account === undefined || token === undefined) throw new Error('Missing D1 credentials')
    for (let attempt = 0; ; attempt++) {
        const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database${path}`, {
            method,
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(60000),
        })
        if (response.status === 429 && attempt < 3) {
            await delay(1000 * Number(response.headers.get('retry-after') ?? 2 ** attempt))
            continue
        }
        const data = (await response.json()) as { success: boolean; result: T; errors?: { code: number }[] }
        if (!response.ok || !data.success) {
            throw new Error(
                `D1 ${method} failed (${response.status}, codes ${data.errors?.map((e) => e.code).join(',')})`
            )
        }
        return data.result
    }
}

export const listDatabases = async (): Promise<Database[]> => {
    const inventory: Database[] = []
    for (let page = 1; ; page++) {
        const batch = await requestD1<Database[]>(`?per_page=100&page=${page}`)
        if (!Array.isArray(batch)) throw new Error('Invalid D1 inventory')
        inventory.push(...batch)
        if (batch.length < 100) return inventory
    }
}

export const inGroups = async <T>(items: T[], run: (item: T) => Promise<void>) => {
    for (let i = 0; i < items.length; i += 4) await Promise.all(items.slice(i, i + 4).map(run))
}

export const readRows = async (id: string, sql: string) => {
    if (!/^SELECT /i.test(sql) || !/^[a-f0-9-]+$/i.test(id)) throw new Error('Invalid preview read')
    const results = await requestD1<{ success: boolean; results: Record<string, unknown>[] }[]>(
        `/${id}/query`,
        'POST',
        { sql }
    )
    if (results.length !== 1 || !results[0].success || !Array.isArray(results[0].results))
        throw new Error('Invalid D1 query response')
    return results[0].results
}
