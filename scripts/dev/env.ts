import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { generateVapidKeys } from '../../packages/api-worker/src/modules/notifications/vapid'

import { API, exists, FRONTEND, show, WORKERS } from './paths'

const LOCAL_ONLY = 'SENTRY_DSN=\nNODE_ENV=development\n'
const VAPID = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']

// Each checkout gets its own pair, so push notifications work locally without a shared secret.
async function vapidVars() {
    const { publicKey, privateKey } = await generateVapidKeys()
    return `VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\n`
}

// `workers` adds Workers from outside this repository, like the private services.
export async function env(workers: string[] = []) {
    for (const dir of [...WORKERS, ...workers]) {
        const devVars = join(dir, '.dev.vars')
        if (!exists(dir) || exists(devVars)) continue

        const example = exampleWithout(join(dir, '.dev.vars.example'), ['SENTRY_DSN', 'NODE_ENV', ...VAPID])
        writeFileSync(devVars, example + LOCAL_ONLY + (dir === API ? await vapidVars() : ''))
        console.log(`created ${show(devVars)}`)
    }

    const dotenv = join(FRONTEND, '.env')
    if (!exists(dotenv)) {
        copyFileSync(join(FRONTEND, '.env.example'), dotenv)
        console.log(`created ${show(dotenv)}`)
    }
}

function exampleWithout(example: string, keys: string[]) {
    if (!exists(example)) return ''
    const lines = readFileSync(example, 'utf8')
        .split('\n')
        .filter((line) => !keys.some((key) => line.startsWith(`${key}=`)))
    const kept = lines.join('\n').trimEnd()
    return kept === '' ? '' : `${kept}\n`
}

if (import.meta.main) await env()
