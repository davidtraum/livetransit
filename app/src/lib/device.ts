const KEY = 'livetransit.device'
const VALID = /^[A-Za-z0-9-]{8,64}$/

let cached: string | null = null

/**
 * Random id of this install, sent with GPS check-ins so the server keeps one
 * position per device. Not linked to anything else about the user.
 */
export function deviceId(): string {
  if (cached) return cached
  let id = localStorage.getItem(KEY)
  if (!id || !VALID.test(id)) {
    // randomUUID only exists on https / localhost
    id = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
    localStorage.setItem(KEY, id)
  }
  cached = id
  return id
}
