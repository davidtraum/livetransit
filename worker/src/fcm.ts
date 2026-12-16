import type { PushPlatform } from '../../shared/notify'

/*
 * Push notifications through Firebase Cloud Messaging (HTTP v1 API), for the
 * Android and the iOS app alike (FCM hands iOS notifications on to APNs).
 * The worker signs in as the service account of the Firebase project: the
 * JSON key from the Firebase console, as the secret FCM_SERVICE_ACCOUNT.
 */

export interface ServiceAccount {
  project_id: string
  client_email: string
  private_key: string
  token_uri: string
}

/** The service account from the secret; null without one (no notifications then). */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw?.trim()) return null
  try {
    const sa = JSON.parse(raw) as Partial<ServiceAccount>
    if (typeof sa.project_id !== 'string' || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string') return null
    return {
      project_id: sa.project_id,
      client_email: sa.client_email,
      private_key: sa.private_key,
      token_uri: typeof sa.token_uri === 'string' && sa.token_uri.startsWith('https://') ? sa.token_uri : 'https://oauth2.googleapis.com/token',
    }
  } catch {
    return null
  }
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const enc = new TextEncoder()

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const jsonPart = (v: unknown) => base64url(enc.encode(JSON.stringify(v)))

function pemBytes(pem: string): Uint8Array {
  const b64 = pem.replace(/-----(BEGIN|END) [A-Z ]+-----/g, '').replace(/\s+/g, '')
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

/** The JWT (RS256) a service account trades for an access token. */
export async function serviceAccountJwt(sa: ServiceAccount, now: number): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', pemBytes(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const iat = Math.floor(now)
  const unsigned = `${jsonPart({ alg: 'RS256', typ: 'JWT' })}.${jsonPart({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri, iat, exp: iat + 3600 })}`
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)))
  return `${unsigned}.${base64url(signature)}`
}

/** Access token of this isolate, renewed a few minutes before it runs out. */
let access: { email: string; token: string; expires: number } | null = null

async function accessToken(sa: ServiceAccount): Promise<string> {
  const now = Date.now() / 1000
  if (access && access.email === sa.client_email && access.expires > now + 300) return access.token
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: await serviceAccountJwt(sa, now) }),
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`fcm token ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const body = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!body.access_token) throw new Error('fcm token: no access_token')
  access = { email: sa.client_email, token: body.access_token, expires: now + (body.expires_in ?? 3600) }
  return access.token
}

/** One notification, ready to go out. */
export interface Push {
  title: string
  body: string
  /** Android notification channel (created by the app) */
  channel: string
  /** a newer notification with the same tag replaces the older one */
  tag: string
  /** groups notifications on iOS */
  thread: string
  /** seconds it is worth delivering; after that it is dropped */
  ttl: number
  /** handed to the app when the notification is tapped */
  data: Record<string, string>
}

/** Accent color of the small icon on Android: Bahnpilot green. */
const ACCENT = '#2f9e44'

/** The request body for messages:send. */
export function fcmMessage(fid: string, platform: PushPlatform, p: Push, now: number) {
  const ttl = Math.max(30, Math.round(p.ttl))
  const message: Record<string, unknown> = {
    fid,
    notification: { title: p.title, body: p.body },
    data: p.data,
  }
  if (platform === 'android') {
    message.android = {
      priority: 'HIGH',
      ttl: `${ttl}s`,
      notification: { channel_id: p.channel, tag: p.tag, color: ACCENT, icon: 'ic_stat_notify', default_sound: true },
    }
  } else {
    message.apns = {
      headers: { 'apns-priority': '10', 'apns-expiration': String(Math.floor(now) + ttl), 'apns-collapse-id': p.tag.slice(0, 64) },
      payload: { aps: { sound: 'default', 'thread-id': p.thread } },
    }
  }
  return { message }
}

/** `unregistered`: the FID is no good any more (app removed, …); stop sending to it. */
export type PushResult = 'sent' | 'unregistered' | 'failed'

/** Whether an error answer of FCM means the target is dead (UNREGISTERED, or no valid FID). */
export function deadTarget(status: number, body: string): boolean {
  if (status === 404) return true
  if (status !== 400) return false
  return /UNREGISTERED|registration token|installation id|\bfid\b/i.test(body)
}

export async function sendPush(sa: ServiceAccount, fid: string, platform: PushPlatform, p: Push): Promise<PushResult> {
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await accessToken(sa)}`, 'content-type': 'application/json' },
      body: JSON.stringify(fcmMessage(fid, platform, p, Date.now() / 1000)),
      signal: AbortSignal.timeout(8000),
    })
    if (res.ok) return 'sent'
    const text = await res.text()
    if (deadTarget(res.status, text)) return 'unregistered'
    // an access token that ran out early: get a new one next time
    if (res.status === 401) access = null
    console.warn(`fcm send ${res.status}`, text.slice(0, 300))
    return 'failed'
  } catch (e) {
    console.warn('fcm send', e instanceof Error ? e.message : e)
    return 'failed'
  }
}
