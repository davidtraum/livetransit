<script setup lang="ts">
import type { StationEquipment, StationHours, StationService } from '@shared/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { facilities, facilitiesError, facilitiesLoading, refreshFacilities } from '@/composables/useStation'
import { intlLocale } from '@/i18n'
import { allDay, groupHours, weekdayName } from '@/lib/stationHours'
import Icon from './Icon.vue'

const { t } = useI18n()

const info = computed(() => (facilities.value?.available ? facilities.value : null))

const elevators = computed(() => info.value?.equipment?.filter((e) => e.kind === 'elevator') ?? [])
const escalators = computed(() => info.value?.equipment?.filter((e) => e.kind === 'escalator') ?? [])
const equipmentGroups = computed(() =>
  [
    { kind: 'elevator' as const, title: t('stop.elevators'), items: elevators.value },
    { kind: 'escalator' as const, title: t('stop.escalators'), items: escalators.value },
  ].filter((g) => g.items.length),
)

const hourRows = computed(() =>
  [
    { key: 'dbInformation', title: t('stop.dbInformationHours'), hours: info.value?.dbInformationHours ?? [] },
    { key: 'staff', title: t('stop.staffHours'), hours: info.value?.staffHours ?? [] },
  ].filter((r) => r.hours.length),
)

/** One line per run of days: "Mo–Fr 06:00–22:00", "Sa, So 07:00–20:00". */
function formatHours(hours: StationHours[]): string[] {
  const locale = intlLocale()
  return groupHours(hours).map((s) => {
    const days =
      s.first === s.last
        ? weekdayName(s.first, locale)
        : `${weekdayName(s.first, locale)}${s.last === s.first + 1 ? ', ' : '–'}${weekdayName(s.last, locale)}`
    return `${days} ${allDay(s) ? t('stop.allDay') : `${s.from}–${s.to}`}`
  })
}

const outOfOrder = (items: StationEquipment[]) => items.filter((e) => e.state === 'inactive').length

function equipmentName(e: StationEquipment): string {
  return e.description ?? t(e.kind === 'elevator' ? 'stop.elevator' : 'stop.escalator')
}

const serviceLabel = (s: StationService) => t(`stop.service.${s}`)

const telLink = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
</script>

<template>
  <div class="info">
    <div v-if="facilitiesLoading && !facilities" class="skeleton">
      <span v-for="n in 5" :key="n" />
    </div>

    <div v-else-if="facilitiesError && !facilities" class="note error">
      <p>{{ t('stop.infoFailed') }}</p>
      <button class="btn retry" type="button" @click="refreshFacilities">{{ t('stop.retry') }}</button>
    </div>

    <p v-else-if="facilities && !info" class="note">{{ t('stop.noInfo') }}</p>

    <template v-else-if="info">
      <div v-if="info.stepFree" class="step-free" :class="info.stepFree">
        <Icon name="accessible" class="step-free-icon" />
        <span>{{ t(`stop.stepFree.${info.stepFree}`) }}</span>
      </div>

      <section v-for="g in equipmentGroups" :key="g.kind" class="section">
        <h3 class="section-title">
          <span>{{ g.title }}</span>
          <span class="summary" :class="{ bad: outOfOrder(g.items) > 0 }">
            {{ outOfOrder(g.items) > 0 ? t('stop.outOfOrder', { n: outOfOrder(g.items) }) : t('stop.allWorking') }}
          </span>
        </h3>
        <ul class="equipment">
          <li v-for="e in g.items" :key="e.id" :class="e.state">
            <Icon :name="e.kind" class="equipment-icon" />
            <span class="equipment-name">{{ equipmentName(e) }}</span>
            <span class="state">{{ t(`stop.state.${e.state}`) }}</span>
          </li>
        </ul>
      </section>
      <p v-if="info.equipment === null" class="note small error">{{ t('stop.equipmentFailed') }}</p>
      <p v-else-if="!equipmentGroups.length" class="note small">{{ t('stop.noEquipment') }}</p>

      <section v-if="info.services.length" class="section">
        <h3 class="section-title">{{ t('stop.facilities') }}</h3>
        <ul class="services">
          <li v-for="s in info.services" :key="s">
            <Icon name="check" class="service-icon" />
            <span>{{ serviceLabel(s) }}</span>
          </li>
        </ul>
      </section>

      <section v-if="hourRows.length" class="section">
        <h3 class="section-title">{{ t('stop.hours') }}</h3>
        <dl class="hours">
          <template v-for="r in hourRows" :key="r.key">
            <dt>{{ r.title }}</dt>
            <dd>
              <span v-for="line in formatHours(r.hours)" :key="line">{{ line }}</span>
            </dd>
          </template>
        </dl>
      </section>

      <section v-if="info.servicePhone || info.address" class="section">
        <a v-if="info.servicePhone" class="contact" :href="telLink(info.servicePhone)">
          <Icon name="phone" class="contact-icon" />
          <span class="contact-text">
            <span class="contact-label">{{ t('stop.servicePhone') }}</span>
            <span>{{ info.servicePhone }}</span>
          </span>
        </a>
        <div v-if="info.address" class="contact">
          <Icon name="pin" class="contact-icon" />
          <span class="contact-text">
            <span class="contact-label">{{ info.name }}</span>
            <span>{{ info.address }}</span>
          </span>
        </div>
      </section>

      <p class="source">{{ t('stop.source') }}</p>
    </template>
  </div>
</template>

<style scoped>
.info {
  padding-top: 4px;
}

.step-free {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 600;
}

.step-free.yes {
  background: var(--green-soft);
  color: var(--green-dark);
}

.step-free.partial {
  background: var(--orange-soft);
  color: var(--orange-dark);
}

.step-free.no {
  background: var(--red-soft);
  color: var(--red-dark);
}

.step-free-icon {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
}

.section {
  margin-top: 16px;
}

.section-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--ink-soft);
}

.summary {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
  color: var(--green-dark);
}

.summary.bad {
  color: var(--red-dark);
}

.equipment,
.services {
  list-style: none;
  margin: 0;
  padding: 0;
}

.equipment li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 6px 4px;
}

.equipment li + li {
  border-top: 2px solid var(--surface-soft);
}

.equipment-icon {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  color: var(--ink-soft);
}

.equipment-name {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 500;
}

.state {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--green-dark);
}

.equipment li.inactive .state,
.equipment li.inactive .equipment-icon {
  color: var(--red);
}

.equipment li.unknown .state {
  color: var(--ink-mute);
}

.services {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 4px 12px;
}

.services li {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  font-size: 14px;
  font-weight: 500;
}

.service-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--green-dark);
}

.hours {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 14px;
  margin: 0;
  font-size: 14px;
}

.hours dt {
  font-weight: 600;
}

.hours dd {
  display: flex;
  flex-direction: column;
  margin: 0;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.contact {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 4px;
  border-radius: 12px;
  color: inherit;
  text-decoration: none;
  font-size: 14px;
}

a.contact:hover,
a.contact:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.contact-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--ink-soft);
}

.contact-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.contact-label {
  font-weight: 600;
}

.source {
  margin: 18px 4px 4px;
  font-size: 12px;
  color: var(--ink-mute);
}

.note {
  margin: 18px 4px;
  font-weight: 500;
  color: var(--ink-soft);
}

.note p {
  margin: 0 0 10px;
}

.note.small {
  margin: 8px 4px;
  font-size: 14px;
}

.note.error {
  color: var(--red-dark);
}

.skeleton {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 16px;
}

.skeleton span {
  height: 18px;
  border-radius: 8px;
  background: linear-gradient(90deg, var(--surface-soft), var(--line), var(--surface-soft));
  background-size: 200% 100%;
  animation: shimmer 1.2s linear infinite;
}

@keyframes shimmer {
  to {
    background-position: -200% 0;
  }
}
</style>
