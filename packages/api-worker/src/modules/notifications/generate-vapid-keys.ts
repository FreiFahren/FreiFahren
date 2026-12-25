import { generateVapidKeys } from './vapid'

const { publicKey, privateKey } = await generateVapidKeys()
console.log(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}`)
