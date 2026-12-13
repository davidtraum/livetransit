/*
 * Sign-in with Google: the app gets an ID token (a JWT signed by Google) from
 * Google Identity Services on the web or the native SDK in the apps, and sends
 * it here. We check the signature against Google's public keys and the claims
 * (issuer, audience = one of our client ids, expiry) before trusting anything in it.
 */

export const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com'])
/** clock difference we tolerate between Google and us */
const SKEW_SECONDS = 300
/** keys are refetched at the latest after this long, also when Google allows longer */
const MAX_KEY_AGE_SECONDS = 6 * 3600
/** an unknown key id refetches the keys, but not more often than this */
const REFETCH_GAP_SECONDS = 60

export class GoogleTokenError extends Error {}

/** What we take from a verified ID token. */
export interface GoogleIdentity {
  /** stable id of the Google account */
  sub: string
  email: string | null
  name: string | null
  givenName: string | null
  /** profile picture, only https URLs on googleusercontent.com */
  picture: string | null
}

interface Jwk extends JsonWebKey {
  kid?: string
}

let keyCache: { keys: Map<string, CryptoKey>; fetchedAt: number; expiresAt: number } | null = null

/** Forgets the cached keys (tests). */
export function resetGoogleKeys() {
  keyCache = null
}

async function loadKeys(now: number): Promise<Map<string, CryptoKey>> {
  const res = await fetch(GOOGLE_CERTS_URL, { headers: { accept: 'application/json' } })
  if (!res.ok) throw new GoogleTokenError(`google certs: HTTP ${res.status}`)
  const body = (await res.json()) as { keys?: Jwk[] }
  const keys = new Map<string, CryptoKey>()
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    keys.set(jwk.kid, key)
  }
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 0)
  keyCache = { keys, fetchedAt: now, expiresAt: now + Math.min(MAX_KEY_AGE_SECONDS, maxAge || 3600) }
  return keys
}

async function keyFor(kid: string, now: number): Promise<CryptoKey> {
  let keys = keyCache && now < keyCache.expiresAt ? keyCache.keys : await loadKeys(now)
  if (!keys.has(kid) && keyCache && now - keyCache.fetchedAt >= REFETCH_GAP_SECONDS) keys = await loadKeys(now)
  const key = keys.get(kid)
  if (!key) throw new GoogleTokenError('unknown signing key')
  return key
}

function b64urlBytes(part: string): Uint8Array {
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4)
  const bin = atob(b64)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

function b64urlJson(part: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(b64urlBytes(part)))
    if (value && typeof value === 'object') return value as Record<string, unknown>
  } catch {
    /* below */
  }
  throw new GoogleTokenError('malformed token')
}

const str = (v: unknown, max = 300) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)

/** A Google profile picture URL we are fine showing to others (and asking for in a usable size). */
export function cleanGooglePicture(raw: unknown): string | null {
  const s = str(raw, 2000)
  if (!s) return null
  try {
    const url = new URL(s)
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.googleusercontent.com')) return null
    // "…=s96-c" is the size Google hands out; the chat and profile want it sharper
    return url.href.replace(/=s\d+(-c)?$/, '=s256-c')
  } catch {
    return null
  }
}

/**
 * Verifies a Google ID token for one of our client ids and returns who signed in.
 * Throws GoogleTokenError when the token is not one we can trust.
 */
export async function verifyGoogleIdToken(token: string, audiences: readonly string[], now = Date.now() / 1000): Promise<GoogleIdentity> {
  if (audiences.length === 0) throw new GoogleTokenError('sign-in is not configured')
  const parts = token.split('.')
  if (parts.length !== 3 || token.length > 4096) throw new GoogleTokenError('malformed token')
  const header = b64urlJson(parts[0])
  const claims = b64urlJson(parts[1])
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new GoogleTokenError('unexpected algorithm')

  const key = await keyFor(header.kid, now)
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), signed)
  if (!ok) throw new GoogleTokenError('bad signature')

  if (!ISSUERS.has(String(claims.iss))) throw new GoogleTokenError('wrong issuer')
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!aud.some((a) => typeof a === 'string' && audiences.includes(a))) throw new GoogleTokenError('wrong audience')
  const exp = Number(claims.exp)
  const iat = Number(claims.iat)
  if (!Number.isFinite(exp) || exp + SKEW_SECONDS < now) throw new GoogleTokenError('expired')
  if (Number.isFinite(iat) && iat - SKEW_SECONDS > now) throw new GoogleTokenError('issued in the future')
  const sub = str(claims.sub, 255)
  if (!sub) throw new GoogleTokenError('no subject')

  const emailVerified = claims.email_verified === true || claims.email_verified === 'true'
  return {
    sub,
    email: emailVerified ? str(claims.email, 320) : null,
    name: str(claims.name),
    givenName: str(claims.given_name),
    picture: cleanGooglePicture(claims.picture),
  }
}

/** The client ids tokens may be issued for (web and iOS), from the worker config. */
export function googleAudiences(env: { GOOGLE_CLIENT_ID?: string; GOOGLE_IOS_CLIENT_ID?: string }): string[] {
  return [env.GOOGLE_CLIENT_ID, env.GOOGLE_IOS_CLIENT_ID].map((v) => v?.trim() ?? '').filter(Boolean)
}
