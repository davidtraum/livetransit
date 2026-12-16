<script setup lang="ts">
import { NOTE_TOPICS, type NoteTopic } from '@shared/notify'
import { useI18n } from 'vue-i18n'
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
</script>

<template>
  <template v-if="notifyAvailable">
    <h2 class="section">{{ t('notify.title') }}</h2>
    <div class="card notify">
      <p class="hint">{{ t('notify.hint') }}</p>

      <div v-if="notifyPermission === 'granted'" class="topics" role="group" :aria-label="t('notify.title')">
        <button
          v-for="topic in NOTE_TOPICS"
          :key="topic"
          class="topic"
          type="button"
          role="switch"
          :aria-checked="notifyTopics[topic]"
          @click="toggle(topic)"
        >
          <span class="topic-text">
            <b>{{ t(`notify.topics.${topic}`) }}</b>
            <span>{{ t(`notify.topics.${topic}Hint`) }}</span>
          </span>
          <span class="switch" :class="{ on: notifyTopics[topic] }"><span class="knob" /></span>
        </button>
      </div>
      <p v-else-if="notifyPermission === 'denied'" class="note">{{ t('notify.denied') }}</p>
      <button v-else-if="notifyPermission === 'prompt'" class="btn btn-primary" type="button" @click="requestNotifications">
        <Icon name="bell" /> {{ t('notify.allow') }}
      </button>

      <p v-if="notifyServer === false" class="note">{{ t('notify.unavailable') }}</p>
      <p v-else-if="notifyFailed" class="note" role="alert">{{ t('notify.failed') }}</p>
      <p class="hint small">{{ t('notify.privacy') }}</p>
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

.hint,
.note {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink-soft);
}

.note {
  color: var(--ink);
}

.hint.small {
  font-size: 13px;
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
  min-height: 60px;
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
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.topic-text b {
  font-size: 16px;
  font-weight: 600;
}

.topic-text span {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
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
