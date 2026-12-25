import type { Bindings } from '../src/app-env'
import { PushDelivery as ProductionPushDelivery } from '../src/modules/notifications/push-delivery'
import { PushTokens as ProductionPushTokens } from '../src/modules/notifications/push-tokens'

// Set by test-utils.ts. Importing it here would load the whole app before a suite can mock parts of it.
export const objectEnv: { current: () => Bindings } = { current: () => ({}) }

// Durable Objects get their own env, so this one hands them what a test set with setTestEnv.
const testBindings = (env: Bindings): Bindings =>
    new Proxy(env, { get: (_, key) => objectEnv.current()[key as keyof Bindings] })

export class PushDelivery extends ProductionPushDelivery {
    constructor(ctx: DurableObjectState, env: Bindings) {
        super(ctx, testBindings(env))
    }
}

export class PushTokens extends ProductionPushTokens {
    constructor(ctx: DurableObjectState, env: Bindings) {
        super(ctx, testBindings(env))
    }
}

export default {}
