<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { isDesktop } from '@/composables/useLayout'
import MapSheet from './MapSheet.vue'
import StationBody from './StationBody.vue'
import StationHeader from './StationHeader.vue'

/** The station shown on the map (#/stop/…). */
const { t } = useI18n()
const router = useRouter()
const expanded = ref(false)

function close() {
  void router.push({ name: 'home' })
}
</script>

<template>
  <MapSheet v-model:expanded="expanded" :label="t('stop.label')" peek="44%" @close="close">
    <template #header>
      <StationHeader :closable="expanded || isDesktop" @close="close" />
    </template>
    <StationBody :show-lines="expanded || isDesktop" />
  </MapSheet>
</template>
