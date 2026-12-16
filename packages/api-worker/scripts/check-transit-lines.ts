import { CITY_SLUGS } from '@freifahren/cities'
import { transitLinesSchema } from '@freifahren/contracts/transit'
import { $ } from 'bun'

const [origin, ...cities] = Bun.argv.slice(2)
for (const city of cities.length ? cities : CITY_SLUGS) {
    const url = new URL('/v0/transit/lines', origin)
    url.searchParams.set('city', city)
    console.log(`Checking ${url}`)
    const body = await $`curl -fsS --retry 3 ${url.href}`.json()
    transitLinesSchema.parse(body)
}
