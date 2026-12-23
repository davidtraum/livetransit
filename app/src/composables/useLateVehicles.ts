import type { LateVehicle } from '@shared/stats'
import { onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useHeadsigns } from './useHeadsigns'

/** Where the vehicles of a "latest right now" list are heading, loaded for those `shown`. */
export function useLateVehicles(shown: () => LateVehicle[]) {
  const { t } = useI18n()
  const { want, headsign } = useHeadsigns()

  watch(shown, (vehicles) => want(vehicles.map((v) => v.id)), { immediate: true })
  onBeforeUnmount(() => want([]))

  return {
    headsign,
    /** "nach Köln Hbf"; the next stop only if the destination could not be loaded */
    direction(v: LateVehicle): string {
      const stop = headsign(v.id)
      if (stop === undefined) return '…'
      return stop ? t('germany.towards', { stop }) : t('germany.nextStop', { stop: v.next })
    },
  }
}
