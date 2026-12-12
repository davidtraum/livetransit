<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { checkin } from '@/composables/useCheckin'
import { locate, userPosition } from '@/composables/useGeolocation'
import { flyTo } from '@/composables/useMap'
import {
  loadingCount,
  nearbyVehicles,
  startSearchCoverage,
  stopSearchCoverage,
  vehicleDataVersion,
  type VehicleSearchHit,
} from '@/composables/useVehicles'
import { fetchTrip } from '@/lib/api'
import DelayChip from './DelayChip.vue'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

/**
 * Shown while not checked in: finds the vehicles around you by GPS, so the one
 * you just boarded is a tap away (and from its trip sheet, the check-in).
 */
const RADIUS = 2000
/** the search coverage expires on its own, keep it alive while the sheet is open */
const COVERAGE_REFRESH_MS = 60_000
const LIST_REFRESH_MS = 3000

const router = useRouter()
const open = ref(false)
const phase = ref<'locating' | 'denied' | 'list'>('locating')
const hits = shallowRef<VehicleSearchHit[]>([])
/** first data around a fresh position can take a moment: say "searching" instead of "nothing here" */
const warmingUp = ref(true)

let listTimer: ReturnType<typeof setInterval> | undefined
let coverageTimer: ReturnType<typeof setInterval> | undefined
let warmTimer: ReturnType<typeof setTimeout> | undefined

/*
 * Tiles only know the stretch a vehicle covers right now, not where it is
 * heading. The direction comes from the trip details (cached by the worker),
 * loaded for the listed vehicles only and kept for the session.
 */
const MAX_PARALLEL = 4
/** trip id → final stop; null = could not be loaded */
const headsigns = reactive(new Map<string, string | null>())
const pending = new Set<string>()

function loadHeadsigns() {
  for (const h of hits.value) {
    if (pending.size >= MAX_PARALLEL) return
    const id = h.vehicle.id
    if (headsigns.has(id) || pending.has(id)) continue
    pending.add(id)
    fetchTrip(id)
      .then((d) => headsigns.set(id, d.headsign ?? d.stops[d.stops.length - 1]?.name ?? null))
      .catch(() => headsigns.set(id, null))
      .finally(() => {
        pending.delete(id)
        if (open.value) loadHeadsigns()
      })
  }
}

function direction(h: VehicleSearchHit): string {
  const id = h.vehicle.id
  if (!headsigns.has(id)) return '…'
  return headsigns.get(id) ?? (h.nextStop ? `über ${h.nextStop}` : 'Ziel unbekannt')
}

function refresh() {
  const p = userPosition.value
  if (!open.value || phase.value !== 'list' || !p) return
  hits.value = nearbyVehicles(p, RADIUS)
  loadHeadsigns()
}

async function show() {
  open.value = true
  phase.value = 'locating'
  hits.value = []
  warmingUp.value = true
  let pos
  try {
    pos = await locate()
  } catch {
    if (open.value) phase.value = 'denied'
    return
  }
  if (!open.value) return
  phase.value = 'list'
  startSearchCoverage(pos)
  flyTo(pos.lon, pos.lat, 14)
  refresh()
  listTimer = setInterval(refresh, LIST_REFRESH_MS)
  coverageTimer = setInterval(() => userPosition.value && startSearchCoverage(userPosition.value), COVERAGE_REFRESH_MS)
  warmTimer = setTimeout(() => (warmingUp.value = false), 6000)
}

function close() {
  open.value = false
  clearInterval(listTimer)
  clearInterval(coverageTimer)
  clearTimeout(warmTimer)
  stopSearchCoverage()
}

function pick(hit: VehicleSearchHit) {
  close()
  void router.push({ name: 'trip', params: { id: hit.vehicle.id } })
}

watch(vehicleDataVersion, refresh)
// checked in somewhere else (or in another tab): the "Mein Zug" badge takes over
watch(checkin, (c) => c && open.value && close())
onBeforeUnmount(close)

const searching = computed(() => hits.value.length === 0 && (warmingUp.value || loadingCount.value > 0))

const distanceText = (m: number) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)
</script>

<template>
  <button v-if="!checkin" class="badge" type="button" @click="show">
    <Icon name="locate" />
    Fahrzeuge in der Nähe
  </button>

  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="open" class="backdrop" @click.self="close">
        <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="nearby-title">
          <header>
            <h2 id="nearby-title">Fahrzeuge in der Nähe</h2>
            <button class="close" type="button" aria-label="Schließen" @click="close"><Icon name="close" /></button>
          </header>

          <p v-if="phase === 'locating'" class="info">
            <Icon name="spinner" class="spin" />
            Suche deinen Standort …
          </p>
          <p v-else-if="phase === 'denied'" class="info">
            Ohne Standort geht das leider nicht. Erlaube den Zugriff auf deinen Standort und versuch es nochmal.
          </p>
          <template v-else>
            <p class="hint">Sitzt du schon drin? Wähl dein Fahrzeug und check ein.</p>
            <ul v-if="hits.length" class="list">
              <li v-for="h in hits" :key="h.vehicle.id">
                <button type="button" class="row" @click="pick(h)">
                  <span class="line"><LineBadge :mode="h.vehicle.mode" :line="h.vehicle.line" size="sm" /></span>
                  <span class="text">
                    <b :class="{ loading: !headsigns.has(h.vehicle.id) }">→ {{ direction(h) }}</b>
                    <span class="meta">
                      <DelayChip :delay="h.vehicle.delay" />
                    </span>
                  </span>
                  <span class="dist">{{ distanceText(h.distance) }}</span>
                  <Icon name="chevron" class="chev" />
                </button>
              </li>
            </ul>
            <p v-else-if="searching" class="info">
              <Icon name="spinner" class="spin" />
              Suche Fahrzeuge …
            </p>
            <p v-else class="info">Gerade keine Fahrzeuge im Umkreis von {{ RADIUS / 1000 }} km.</p>
          </template>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 16px 9px 12px;
  border-radius: 999px;
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  font-size: 14px;
  font-weight: 800;
  color: var(--ink);
  white-space: nowrap;
  pointer-events: auto;
  transition:
    transform 80ms ease,
    border-bottom-width 80ms ease;
}

.badge:active {
  transform: translateY(2px);
  border-bottom-width: 2px;
}

.badge svg {
  width: 18px;
  height: 18px;
  color: var(--blue);
}

.backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);
}

.sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 480px;
  max-height: 75%;
  padding: 18px 16px calc(16px + env(safe-area-inset-bottom, 0px));
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--surface);
  box-shadow: var(--shadow-float);
}

header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 4px;
}

h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 900;
  color: var(--ink);
}

.close {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 2px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
}

.close svg {
  width: 16px;
  height: 16px;
}

.hint {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
}

.info {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px 0 8px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
}

.info svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
}

.list li + li {
  border-top: 2px solid var(--line);
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 2px;
  border: 0;
  background: none;
  color: inherit;
  text-align: left;
}

.line {
  display: flex;
  justify-content: center;
  width: 64px;
  flex-shrink: 0;
}

.text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.text b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 800;
  color: var(--ink);
}

.text b.loading {
  color: var(--ink-mute);
}

.meta {
  display: flex;
}

.dist {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.chev {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.sheet-enter-active,
.sheet-leave-active {
  transition: background-color 200ms ease;
}

.sheet-enter-active .sheet,
.sheet-leave-active .sheet {
  transition: transform 220ms ease;
}

.sheet-enter-from,
.sheet-leave-to {
  background-color: transparent;
}

.sheet-enter-from .sheet,
.sheet-leave-to .sheet {
  transform: translateY(100%);
}

@media (min-width: 768px) {
  .backdrop {
    align-items: center;
  }

  .sheet {
    max-height: 70%;
    border-radius: var(--radius-lg);
  }

  .sheet-enter-from .sheet,
  .sheet-leave-to .sheet {
    transform: translateY(24px);
    opacity: 0;
  }
}
</style>
