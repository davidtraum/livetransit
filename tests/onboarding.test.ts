import { beforeEach, describe, expect, it, vi } from 'vitest'

// Capacitor Preferences, as the app's storage helper sees it
const stored = new Map<string, unknown>()
vi.mock('../app/src/lib/storage', () => ({
  loadJson: async (key: string, fallback: unknown) => (stored.has(key) ? stored.get(key) : fallback),
  saveJson: (key: string, value: unknown) => void stored.set(key, value),
}))

const { finishOnboarding, loadOnboarding, ONBOARDING_VERSION, onboardingOpen } = await import('../app/src/composables/useOnboarding')

describe('tutorial on the first start', () => {
  beforeEach(() => {
    stored.clear()
    onboardingOpen.value = false
  })

  it('opens when it was never seen', async () => {
    await loadOnboarding()
    expect(onboardingOpen.value).toBe(true)
  })

  it('stays closed once it was finished or skipped', async () => {
    await loadOnboarding()
    finishOnboarding()
    expect(onboardingOpen.value).toBe(false)
    expect(stored.get('livetransit.onboarding')).toBe(ONBOARDING_VERSION)

    await loadOnboarding()
    expect(onboardingOpen.value).toBe(false)
  })

  it('comes back once for a reworked version', async () => {
    stored.set('livetransit.onboarding', ONBOARDING_VERSION - 1)
    await loadOnboarding()
    expect(onboardingOpen.value).toBe(true)
  })

  it('treats an unreadable value as not seen', async () => {
    stored.set('livetransit.onboarding', 'yes')
    await loadOnboarding()
    expect(onboardingOpen.value).toBe(true)
  })
})
