// The key pair that identifies this server to the browsers' push services (RFC 8292). Both keys use
// the base64url format of the `web-push` CLI: the raw public point and the private scalar.
export type VapidKeys = { publicKey: string; privateKey: string }

// What WebCrypto accepts: never backed by shared memory.
export type Bytes = Uint8Array<ArrayBuffer>

const P256 = { name: 'ECDSA', namedCurve: 'P-256' }

export const toBase64Url = (bytes: Bytes): string =>
    btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '')

export const fromBase64Url = (value: string): Bytes =>
    Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0))

export const generateVapidKeys = async (): Promise<VapidKeys> => {
    const pair = (await crypto.subtle.generateKey(P256, true, ['sign', 'verify'])) as CryptoKeyPair
    const publicKey = (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer
    const { d } = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey
    if (d === undefined) throw new Error('Generated VAPID key has no private part')
    return { publicKey: toBase64Url(new Uint8Array(publicKey)), privateKey: d }
}
