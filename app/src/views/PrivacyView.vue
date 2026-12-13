<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import Icon from '@/components/Icon.vue'

/** Privacy policy, reachable from the profile and at /datenschutz (the link on Google's consent screen). */
const { t } = useI18n()
const router = useRouter()

const CONTACT = 'david@traum.me'
const sections = ['hosting', 'map', 'location', 'chat', 'account', 'device', 'legal', 'rights'] as const

function back() {
  if (window.history.state?.back) router.back()
  else void router.push('/profil')
}
</script>

<template>
  <section class="page" :aria-label="t('privacy.title')">
    <article class="inner">
      <button class="back" type="button" @click="back">
        <Icon name="chevron" class="back-icon" /> {{ t('common.back') }}
      </button>
      <h1>{{ t('privacy.title') }}</h1>
      <p class="updated">{{ t('privacy.updated') }}</p>
      <p class="lead">{{ t('privacy.intro') }}</p>

      <div class="card">
        <h2>{{ t('privacy.controllerTitle') }}</h2>
        <i18n-t keypath="privacy.controller" tag="p" scope="global">
          <template #email><a :href="`mailto:${CONTACT}`">{{ CONTACT }}</a></template>
        </i18n-t>
      </div>

      <div v-for="s in sections" :key="s" class="card">
        <h2>{{ t(`privacy.${s}Title`) }}</h2>
        <i18n-t :keypath="`privacy.${s}`" tag="p" scope="global">
          <template #email><a :href="`mailto:${CONTACT}`">{{ CONTACT }}</a></template>
        </i18n-t>
      </div>
    </article>
  </section>
</template>

<style scoped>
.page {
  position: absolute;
  inset: 0;
  z-index: 45;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--surface-soft);
}

.inner {
  max-width: 720px;
  margin: 0 auto;
  padding: calc(var(--safe-top) + 12px) calc(var(--safe-right) + 12px) 32px calc(var(--safe-left) + 12px);
}

.back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 4px 0 0;
  padding: 6px 4px;
  border: 0;
  background: none;
  color: var(--ink-soft);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}

.back-icon {
  width: 18px;
  height: 18px;
  transform: rotate(180deg);
}

h1 {
  margin: 6px 4px 4px;
  font-size: 26px;
  font-weight: 900;
  letter-spacing: -0.01em;
}

.updated {
  margin: 0 4px 12px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-mute);
}

.lead {
  margin: 0 4px 14px;
  font-weight: 700;
  line-height: 1.5;
}

.card {
  margin: 0;
  padding: 14px;
  border-radius: var(--radius-lg);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
}

.card + .card {
  margin-top: 10px;
}

h2 {
  margin: 0 0 6px;
  font-size: 16px;
  font-weight: 900;
}

.card p {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--ink-soft);
}

a {
  color: inherit;
  font-weight: 800;
}
</style>
