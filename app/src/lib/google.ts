import { Capacitor } from '@capacitor/core'
import type { AuthConfig } from '@shared/types'

/*
 * Sign-in with Google, giving an ID token for the worker to check.
 * Web: Google Identity Services draws its own button (no OAuth redirect to set up).
 * Apps: the native Google SDK through @capgo/capacitor-social-login, since
 * Google does not allow its sign-in page inside a webview.
 */

interface GsiButtonOptions {
  type?: 'standard' | 'icon'
  theme?: 'outline' | 'filled_blue' | 'filled_black'
  size?: 'large' | 'medium' | 'small'
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
  shape?: 'rectangular' | 'pill' | 'circle' | 'square'
  logo_alignment?: 'left' | 'center'
  width?: number
  locale?: string
}

interface GsiId {
  initialize(options: {
    client_id: string
    callback: (response: { credential?: string }) => void
    auto_select?: boolean
    cancel_on_tap_outside?: boolean
    use_fedcm_for_button?: boolean
    itp_support?: boolean
  }): void
  renderButton(parent: HTMLElement, options: GsiButtonOptions): void
  disableAutoSelect(): void
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GsiId } }
  }
}

const GSI_SRC = 'https://accounts.google.com/gsi/client'
let gsiLoading: Promise<GsiId> | null = null
let initializedFor: string | null = null
/** where the next credential goes; the button calls back into whoever drew it last */
let onCredential: ((credential: string) => void) | null = null

export const isNativeApp = () => Capacitor.isNativePlatform()

function loadGsi(): Promise<GsiId> {
  gsiLoading ??= new Promise<GsiId>((resolve, reject) => {
    const ready = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('gsi missing')))
    const script = document.createElement('script')
    script.src = GSI_SRC
    script.async = true
    script.onload = ready
    script.onerror = () => reject(new Error('gsi failed to load'))
    document.head.appendChild(script)
  }).catch((e: unknown) => {
    gsiLoading = null // try again next time (offline for a moment)
    throw e
  })
  return gsiLoading
}

/** Draws Google's sign-in button into `el` (web only); `callback` gets the ID token after a sign-in. */
export async function renderGoogleButton(
  el: HTMLElement,
  clientId: string,
  callback: (credential: string) => void,
  options: { locale: string; width: number; dark: boolean },
): Promise<void> {
  const gsi = await loadGsi()
  if (initializedFor !== clientId) {
    gsi.initialize({
      client_id: clientId,
      callback: (res) => res.credential && onCredential?.(res.credential),
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_button: true,
      itp_support: true,
    })
    initializedFor = clientId
  }
  onCredential = callback
  el.replaceChildren()
  gsi.renderButton(el, {
    type: 'standard',
    theme: options.dark ? 'filled_black' : 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'pill',
    logo_alignment: 'center',
    // Google allows 200–400 px
    width: Math.max(200, Math.min(400, Math.round(options.width))),
    locale: options.locale,
  })
}

let nativeReadyFor: string | null = null

/** Native Google sign-in in the apps; resolves to the ID token, rejects when cancelled or not possible. */
export async function nativeGoogleSignIn(config: AuthConfig): Promise<string> {
  if (!config.googleClientId) throw new Error('not configured')
  const { SocialLogin } = await import('@capgo/capacitor-social-login')
  const key = `${config.googleClientId}|${config.googleIosClientId ?? ''}`
  if (nativeReadyFor !== key) {
    await SocialLogin.initialize({
      google: {
        webClientId: config.googleClientId,
        iOSClientId: config.googleIosClientId ?? undefined,
        // the backend's client; the worker accepts ID tokens for the web and for the iOS client
        iOSServerClientId: config.googleClientId,
        mode: 'online',
      },
    })
    nativeReadyFor = key
  }
  const { result } = await SocialLogin.login({ provider: 'google', options: {} })
  const idToken = 'idToken' in result ? result.idToken : null
  if (!idToken) throw new Error('no id token')
  return idToken
}

/** True when the user closed Google's sign-in themselves (no error to show). */
export function isCancelled(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code
  return code === 'USER_CANCELLED' || /cancel/i.test(e instanceof Error ? e.message : String(e))
}

/** After signing out: Google should ask which account next time instead of picking the last one. */
export async function forgetGoogleSignIn(): Promise<void> {
  try {
    if (isNativeApp()) {
      if (!nativeReadyFor) return
      const { SocialLogin } = await import('@capgo/capacitor-social-login')
      await SocialLogin.logout({ provider: 'google' })
    } else {
      window.google?.accounts?.id?.disableAutoSelect()
    }
  } catch {
    /* nothing to forget */
  }
}
