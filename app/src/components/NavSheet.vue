<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { navOptions, type NavPlatform, type NavTarget } from '@/lib/navigation'
import ActionSheet from './ActionSheet.vue'
import Icon from './Icon.vue'

/** Choice of the maps or navigation app that shows the way on foot to a stop. */
const props = defineProps<{ open: boolean; target: NavTarget | null }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const platform = Capacitor.getPlatform() as NavPlatform
// Apple Maps first on iPhone, iPad and Mac (the browser there too)
const apple = platform === 'ios' || (platform === 'web' && /iPhone|iPad|Macintosh/.test(navigator.userAgent))

const options = computed(() => (props.target ? navOptions(props.target, platform, apple) : []))
</script>

<template>
  <ActionSheet :open="open && !!target" :title="t('current.guide.navigateTitle', { stop: target?.name ?? '' })" @close="emit('close')">
    <p class="hint">{{ t('current.guide.navigateHint') }}</p>
    <ul class="apps">
      <li v-for="o in options" :key="o.app">
        <a class="app" :href="o.href" target="_blank" rel="noopener noreferrer" @click="emit('close')">
          <span>{{ t(`current.guide.navApp.${o.app}`) }}</span>
          <Icon name="chevron" />
        </a>
      </li>
    </ul>
  </ActionSheet>
</template>

<style scoped>
.hint {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.apps {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}

.apps li + li {
  border-top: 1px solid var(--line);
}

.app {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 0 14px;
  background: var(--surface);
  color: var(--ink);
  font-size: 16px;
  font-weight: 600;
  text-decoration: none;
}

.app span {
  flex: 1;
  min-width: 0;
}

.app:active {
  background: var(--surface-soft);
}

.app:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -2px;
}

.app svg {
  width: 16px;
  height: 16px;
  color: var(--ink-mute);
}
</style>
