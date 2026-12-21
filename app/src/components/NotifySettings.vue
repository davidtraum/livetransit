<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import { NOTE_TOPICS, type NoteTopic } from '@shared/notify'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { liveStatus } from '@/composables/useLiveJourney'
import {
  notifyAvailable,
  notifyFailed,
  notifyPermission,
  notifyServer,
  notifyTopics,
  requestNotifications,
  setNotifyTopic,
} from '@/composables/useNotifications'
import Icon from './Icon.vue'

/** Profile tab, native apps only: allow notifications and pick which ones come. */
const { t } = useI18n()

const toggle = (topic: NoteTopic) => setNotifyTopic(topic, !notifyTopics.value[topic])

const ios = Capacitor.getPlatform() === 'ios'
/** the journey live needs a device that can show it (iOS 16.2 and later) */
const topics = computed(() => NOTE_TOPICS.filter((topic) => topic !== 'live' || liveStatus.value?.supported !== false))
const hint = (topic: NoteTopic) => (topic !== 'live' ? null : ios ? t('notify.live.ios') : t('notify.topics.liveHint'))
/** on, but not allowed in the system settings (iOS: Live Activities) */
const liveOff = computed(() => notifyTopics.value.live && liveStatus.value?.supported === true && !liveStatus.value.enabled)
const liveOn = computed(() => notifyTopics.value.live && liveStatus.value?.supported === true && liveStatus.value.enabled)
</script>

<template>
  <template v-if="notifyAvailable">
    <h2 class="section">{{ t('notify.title') }}</h2>
    <div class="card notify">
      <div v-if="notifyPermission === 'granted'" class="topics" role="group" :aria-label="t('notify.title')">
        <button
          v-for="topic in topics"
          :key="topic"
          class="topic"
          type="button"
          role="switch"
          :aria-checked="notifyTopics[topic]"
          @click="toggle(topic)"
        >
          <span class="topic-text">
            {{ t(`notify.topics.${topic}`) }}
            <span v-if="hint(topic)" class="topic-hint">{{ hint(topic) }}</span>
          </span>
          <span class="switch" :class="{ on: notifyTopics[topic] }"><span class="knob" /></span>
        </button>
      </div>
      <p v-if="notifyPermission === 'granted' && liveOff" class="note">{{ t('notify.live.off') }}</p>
      <p v-else-if="notifyPermission === 'granted' && liveOn" class="hint">{{ t('notify.live.only') }}</p>
      <p v-if="notifyPermission === 'denied'" class="note">{{ t('notify.denied') }}</p>
      <button v-else-if="notifyPermission === 'prompt'" class="btn btn-primary" type="button" @click="requestNotifications">
        <Icon name="bell" /> {{ t('notify.allow') }}
      </button>

      <p v-if="notifyServer === false" class="note">{{ t('notify.unavailable') }}</p>
      <p v-else-if="notifyFailed" class="note" role="alert">{{ t('notify.failed') }}</p>
    </div>
  </template>
</template>

<style scoped>
.section {
  margin: 22px 4px 10px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.card {
  margin: 0;
  padding: 14px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
}

.notify {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.note {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink);
}

.btn svg {
  width: 18px;
  height: 18px;
}

.topics {
  display: flex;
  flex-direction: column;
  margin: 0 -14px;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.topic {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 10px 14px;
  border: 0;
  background: none;
  text-align: left;
}

.topic + .topic {
  border-top: 1px solid var(--line);
}

.topic:hover,
.topic:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.topic-text {
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
}

.topic-hint {
  display: block;
  margin-top: 2px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ink-soft);
}

.hint {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink-soft);
}

.switch {
  position: relative;
  width: 46px;
  height: 28px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--line-dark);
  transition: background 160ms ease;
}

.switch.on {
  background: var(--green);
}

.knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgb(0 0 0 / 20%);
  transition: transform 160ms ease;
}

.switch.on .knob {
  transform: translateX(18px);
}
</style>
