import { env } from './env'
import { install } from './install'
import { seed } from './seed'

await install()
await env()
await seed()
