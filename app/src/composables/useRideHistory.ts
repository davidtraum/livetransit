import type { RideRecord } from '@shared/types'
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { accountReady, checkSession, deleteRide, signedIn } from '@/composables/useAccount'
import { fetchRides } from '@/lib/api'
import { serverNow } from '@/lib/clock'

/**
 * Every ride of the account (GET /api/me/rides), for the pages behind the profile
 * (statistics, all rides). Loads once the account is known; signed out, it goes back to the profile.
 */
export function useRideHistory() {
  const router = useRouter()
  const rides = shallowRef<RideRecord[] | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  /** "now" of the page: when the rides were loaded */
  const now = ref(serverNow())
  let controller: AbortController | null = null

  async function load() {
    controller?.abort()
    const c = (controller = new AbortController())
    loading.value = true
    failed.value = false
    try {
      const history = await fetchRides(c.signal)
      now.value = serverNow()
      rides.value = history.rides
    } catch (e) {
      if (c.signal.aborted) return
      if (!checkSession(e)) failed.value = true
    } finally {
      if (controller === c) loading.value = false
    }
  }

  /** Deletes a finished ride (with its points); false if that did not work. */
  async function remove(id: string): Promise<boolean> {
    if (!(await deleteRide(id))) return false
    if (rides.value) rides.value = rides.value.filter((r) => r.id !== id)
    return true
  }

  // only for the signed-in: without an account there is nothing to show
  watch(
    [accountReady, signedIn],
    ([ready, inside]) => {
      if (!ready) return
      if (!inside) void router.replace('/profile')
      else if (!rides.value && !loading.value) void load()
    },
    { immediate: true },
  )

  onBeforeUnmount(() => controller?.abort())

  return { rides, loading, failed, now, load, remove }
}
