import { isRailStop } from '@shared/modes'
import type { ModeGroup } from '@shared/types'
import { computed } from 'vue'
import { selectedStopId, stopInfo } from '@/composables/useStation'
import { getStop } from '@/composables/useStops'
import { t } from '@/i18n'

/** What the map already knows of the station shown, until its details arrive. */
export const stationMarker = computed(() => (selectedStopId.value ? getStop(selectedStopId.value) : undefined))
export const stationName = computed(() => stationMarker.value?.name ?? stopInfo.value?.name ?? t('stop.label'))
export const stationModes = computed<ModeGroup[]>(() =>
  stopInfo.value?.modes.length ? stopInfo.value.modes : (stationMarker.value?.modes ?? []),
)
/** Facilities, elevators etc. come from DB: only stations have them. */
export const hasInfoTab = computed(() => isRailStop(stationModes.value))
