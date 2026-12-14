import { DurableObject } from 'cloudflare:workers'
import { cleanName } from '../../shared/chat'
import type { AccountView, RideHistory, SavedState } from '../../shared/types'
import { AccountStore, type ChatIdentity, type PictureType, type RideInfo, type StoredPicture } from './account'
import { RateLimiter } from './chat'
import { CheckinHolder, type ClaimResult } from './checkins'
import type { GoogleIdentity } from './google'
import { jevAsk, moderate } from './moderation'

export type AccountResult =
  | { ok: true; account: AccountView }
  | { ok: false; reason: 'unauthorized' | 'invalid' | 'rejected' }
  | { ok: false; reason: 'rate-limited'; retryAfter: number }

const UNAUTHORIZED = { ok: false, reason: 'unauthorized' } as const
const now = () => Date.now() / 1000

/**
 * One account (one object per Google account, named after its subject id).
 * Its id is the public id of the account: in session tokens and picture URLs.
 * Every method but `signIn` and `picture` needs the secret of a session.
 */
export class Account extends DurableObject<Env> {
  private store = new AccountStore(this.ctx.storage, this.ctx.id.toString())
  /** name changes and picture uploads: each name costs a check with Jev */
  private limiter = new RateLimiter(1, 10, 60)
  /** one check-in per account, whatever the number of devices */
  private holder = new CheckinHolder()

  signIn(google: GoogleIdentity, nameHint: string | null): Promise<{ secret: string; account: AccountView }> {
    return this.store.signIn(google, nameHint, now())
  }

  async me(secret: string): Promise<AccountView | null> {
    return (await this.store.authenticate(secret, now())) ? await this.store.view() : null
  }

  /** Every ride the account keeps, newest first. */
  async rides(secret: string): Promise<RideHistory | null> {
    return (await this.store.authenticate(secret, now())) ? { rides: await this.store.rides() } : null
  }

  /** Deletes a finished ride from the history; null for an unknown session, false for an unknown ride. */
  async deleteRide(secret: string, id: string): Promise<AccountView | null | false> {
    if (!(await this.store.authenticate(secret, now()))) return null
    return (await this.store.deleteRide(id)) ? await this.store.view() : false
  }

  /** Changes the display name, unless Jev finds it offensive. */
  async rename(secret: string, raw: string): Promise<AccountResult> {
    if (!(await this.store.authenticate(secret, now()))) return UNAUTHORIZED
    const name = cleanName(raw)
    if (!name) return { ok: false, reason: 'invalid' }
    const retryAfter = this.limiter.take('change', now())
    if (retryAfter > 0) return { ok: false, reason: 'rate-limited', retryAfter }
    const rejected = await moderate(jevAsk(this.env.TYPESAFE_API_KEY), { name })
    if (rejected.length) return { ok: false, reason: 'rejected' }
    await this.store.setName(name)
    return { ok: true, account: await this.store.view() }
  }

  async setPicture(secret: string, bytes: Uint8Array, type: PictureType): Promise<AccountResult> {
    if (!(await this.store.authenticate(secret, now()))) return UNAUTHORIZED
    const retryAfter = this.limiter.take('change', now())
    if (retryAfter > 0) return { ok: false, reason: 'rate-limited', retryAfter }
    await this.store.setPicture(bytes, type)
    return { ok: true, account: await this.store.view() }
  }

  async usePicture(secret: string, source: 'google' | 'none'): Promise<AccountResult> {
    if (!(await this.store.authenticate(secret, now()))) return UNAUTHORIZED
    if (!(await this.store.usePicture(source))) return { ok: false, reason: 'invalid' }
    return { ok: true, account: await this.store.view() }
  }

  /** Saved connections: merges the device's with the account's; null for an unknown session. */
  async syncSaved(secret: string, theirs: SavedState): Promise<SavedState | null> {
    if (!(await this.store.authenticate(secret, now()))) return null
    return this.store.syncSaved(theirs, now())
  }

  /** The uploaded picture, for everybody who sees the person in a chat. */
  picture(): Promise<StoredPicture | null> {
    return this.store.picture()
  }

  /**
   * Signed in and on board: an accepted check-in report (`shared`, time for the
   * points and the history) or a claim without a shared position (history only).
   */
  async ride(secret: string, info: RideInfo, shared = true): Promise<void> {
    // the time the report came in, not the time it is through the checks
    const t = now()
    if (await this.store.authenticate(secret, t)) await this.store.recordRide(info, t, shared)
  }

  /**
   * A device of the account is checked in on `trip` since `started`: it takes
   * over the account's check-in unless another device started one later.
   * null for an unknown session.
   */
  async claimCheckin(secret: string, device: string, trip: string, started: number): Promise<ClaimResult | null> {
    const t = now()
    if (!(await this.store.authenticate(secret, t))) return null
    return this.holder.claim(device, trip, started, t)
  }

  /** Check-out of `device`; the ride only ends if that device held the account's check-in. */
  async endRide(secret: string, trip: string, device: string): Promise<void> {
    const t = now()
    if (!(await this.store.authenticate(secret, t))) return
    if (this.holder.release(device)) await this.store.endRide(trip, t)
  }

  /** How the person shows up in the chat; null for an unknown session. */
  async chatIdentity(secret: string): Promise<ChatIdentity | null> {
    return (await this.store.authenticate(secret, now())) ? this.store.identity() : null
  }

  async signOut(secret: string): Promise<void> {
    await this.store.signOut(secret)
  }

  /** Deletes the account with everything in it. */
  async deleteAccount(secret: string): Promise<boolean> {
    if (!(await this.store.authenticate(secret, now()))) return false
    await this.store.deleteAll()
    return true
  }
}
