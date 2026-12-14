import { levelInfo } from '@shared/account'
import { cleanName } from '@shared/chat'
import type { AccountView, AuthConfig } from '@shared/types'
import { computed, ref, shallowRef } from 'vue'
import { t } from '@/i18n'
import {
  ApiError,
  choosePictureSource,
  deleteAccount as deleteAccountRequest,
  deleteRide as deleteRideRequest,
  endSession,
  fetchAccount,
  fetchAuthConfig,
  renameAccount,
  setAuthToken,
  signInWithGoogle,
  uploadPicture,
} from '@/lib/api'
import { forgetGoogleSignIn } from '@/lib/google'
import { squarePicture } from '@/lib/picture'
import { loadJson, saveJson } from '@/lib/storage'
import { toast } from './useToast'

/*
 * The account (sign-in with Google): profile, level and rides. The session
 * token and the last known state of the account are kept with Capacitor
 * Preferences, so the profile also shows offline and survives a restart.
 */

const TOKEN_KEY = 'livetransit.session'
const ACCOUNT_KEY = 'livetransit.account'

/** The signed-in account; null when signed out. */
export const account = shallowRef<AccountView | null>(null)
/** false until the stored session has been read */
export const accountReady = ref(false)
/** null until loaded; its client ids are null when the server has no sign-in set up */
export const authConfig = shallowRef<AuthConfig | null>(null)
export const authConfigFailed = ref(false)

export const signedIn = computed(() => account.value !== null)
export const accountLevel = computed(() => levelInfo(account.value?.points ?? 0))

/** session token, while signed in */
let session: string | null = null

/** Reads the stored session and refreshes the account from the server (call once at start). */
export async function loadAccount(): Promise<void> {
  session = await loadJson<string | null>(TOKEN_KEY, null)
  if (session) {
    setAuthToken(session)
    const stored = await loadJson<AccountView | null>(ACCOUNT_KEY, null)
    account.value = stored && fillStoredView(stored)
  }
  accountReady.value = true
  await refreshAccount()
}

/** Fetches the account again (points, rides); a session the server no longer knows signs out. */
export async function refreshAccount(): Promise<void> {
  if (!session) return
  try {
    keep(await fetchAccount())
  } catch (e) {
    checkSession(e)
  }
}

export async function loadAuthConfig(): Promise<AuthConfig | null> {
  if (authConfig.value) return authConfig.value
  try {
    authConfig.value = await fetchAuthConfig()
    authConfigFailed.value = false
  } catch {
    authConfigFailed.value = true
  }
  return authConfig.value
}

export type SignInResult = 'ok' | 'failed'

/** Signs in with a Google ID token; `chatName` (if set) becomes the name of a new account. */
export async function signIn(credential: string, chatName: string | null): Promise<SignInResult> {
  try {
    const result = await signInWithGoogle(credential, cleanName(chatName))
    session = result.token
    setAuthToken(session)
    saveJson(TOKEN_KEY, session)
    keep(result.account)
    return 'ok'
  } catch {
    return 'failed'
  }
}

/** Signs out on this device. */
export async function signOut(): Promise<void> {
  await endSession().catch(() => undefined)
  forget()
  void forgetGoogleSignIn()
  toast(t('profile.signedOut'))
}

export type ChangeResult = 'ok' | 'invalid' | 'rejected' | 'rate-limited' | 'failed'

export async function rename(raw: string): Promise<ChangeResult> {
  const name = cleanName(raw)
  if (!name) return 'invalid'
  return change(() => renameAccount(name))
}

/** Scales a picked image down and uploads it as the profile picture. */
export async function changePicture(file: File): Promise<ChangeResult> {
  let picture: Blob
  try {
    picture = await squarePicture(file)
  } catch {
    return 'invalid'
  }
  return change(() => uploadPicture(picture))
}

export function usePictureSource(source: 'google' | 'none'): Promise<ChangeResult> {
  return change(() => choosePictureSource(source))
}

/** Deletes a finished ride from the history; a ride the server no longer has counts as deleted. */
export async function deleteRide(id: string): Promise<boolean> {
  try {
    keep(await deleteRideRequest(id))
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      void refreshAccount()
      return true
    }
    checkSession(e)
    return false
  }
}

/** Deletes the account on the server with everything in it; false if that did not work. */
export async function deleteAccount(): Promise<boolean> {
  try {
    await deleteAccountRequest()
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) return false
  }
  forget()
  void forgetGoogleSignIn()
  toast(t('profile.deleted'), 4500)
  return true
}

/**
 * For any request sent with the session: a 401 means the server no longer
 * knows it (deleted on another device, signed out everywhere). Returns true then.
 */
export function checkSession(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 401 || !session) return false
  forget()
  toast(t('profile.errors.sessionExpired'), 4500)
  return true
}

async function change(request: () => Promise<AccountView>): Promise<ChangeResult> {
  try {
    keep(await request())
    return 'ok'
  } catch (e) {
    if (checkSession(e) || !(e instanceof ApiError)) return 'failed'
    if (e.status === 422) return 'rejected'
    if (e.status === 400 || e.status === 413) return 'invalid'
    if (e.status === 429) return 'rate-limited'
    return 'failed'
  }
}

/** A view stored by an older version of the app lacks what came later (until the next refresh). */
function fillStoredView(view: AccountView): AccountView {
  const rides = (view.rides ?? []).map((r) => ({ ...r, depDelay: r.depDelay ?? null, arrDelay: r.arrDelay ?? null, meters: r.meters ?? null }))
  return { ...view, rides, rideCount: view.rideCount ?? rides.length, seconds: view.seconds ?? 0 }
}

function keep(view: AccountView) {
  account.value = view
  saveJson(ACCOUNT_KEY, view)
}

function forget() {
  session = null
  setAuthToken(null)
  account.value = null
  saveJson(TOKEN_KEY, null)
  saveJson(ACCOUNT_KEY, null)
}
