<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import ActionSheet from '@/components/ActionSheet.vue'
import Icon from '@/components/Icon.vue'
import NotifySettings from '@/components/NotifySettings.vue'
import { account, deleteAccount, signOut } from '@/composables/useAccount'
import { setTheme, THEME_CHOICES, themeChoice } from '@/composables/useTheme'
import { languageChoice, setLanguage, type LanguageChoice } from '@/i18n'
import { LOCALES } from '@/i18n/detect'

/** Settings, behind the gear on the profile: notifications, light or dark, language and – signed in – the account itself. */
const { t } = useI18n()
const router = useRouter()

function back() {
  if (window.history.state?.back) router.back()
  else void router.push('/profile')
}

/* ---- language ---- */

const languages = computed(() => [
  { id: 'auto' as LanguageChoice, label: t('profile.languageAuto'), lang: undefined },
  ...LOCALES.map((l) => ({ id: l as LanguageChoice, label: t(`profile.languages.${l}`), lang: l })),
])

/* ---- account ---- */

const deleteOpen = ref(false)
const deleting = ref(false)
const deleteError = ref<string | null>(null)

async function leave() {
  await signOut()
  void router.replace('/profile')
}

function askDelete() {
  deleteError.value = null
  deleteOpen.value = true
}

async function confirmDelete() {
  if (deleting.value) return
  deleting.value = true
  const ok = await deleteAccount()
  deleting.value = false
  if (!ok) {
    deleteError.value = t('profile.errors.deleteFailed')
    return
  }
  deleteOpen.value = false
  void router.replace('/profile')
}
</script>

<template>
  <section class="page" :aria-label="t('settings.title')">
    <div class="inner">
      <button class="back" type="button" @click="back">
        <Icon name="chevron" class="back-icon" /> {{ t('common.back') }}
      </button>
      <h1>{{ t('settings.title') }}</h1>

      <!-- notifications: in the apps, signed in or not -->
      <NotifySettings />

      <!-- light, dark or as the system has it -->
      <h2 class="section">{{ t('settings.theme') }}</h2>
      <div class="card list" role="radiogroup" :aria-label="t('settings.theme')">
        <button
          v-for="c in THEME_CHOICES"
          :key="c"
          class="option"
          type="button"
          role="radio"
          :aria-checked="themeChoice === c"
          @click="setTheme(c)"
        >
          <span class="option-label">{{ t(`settings.themes.${c}`) }}</span>
          <span class="radio" :class="{ on: themeChoice === c }"><Icon v-if="themeChoice === c" name="check" /></span>
        </button>
      </div>

      <!-- language: for everybody, signed in or not -->
      <h2 class="section">{{ t('profile.language') }}</h2>
      <div class="card list" role="radiogroup" :aria-label="t('profile.language')">
        <button
          v-for="l in languages"
          :key="l.id"
          class="option"
          type="button"
          role="radio"
          :aria-checked="languageChoice === l.id"
          :lang="l.lang"
          @click="setLanguage(l.id)"
        >
          <span class="option-label">{{ l.label }}</span>
          <span class="radio" :class="{ on: languageChoice === l.id }"><Icon v-if="languageChoice === l.id" name="check" /></span>
        </button>
      </div>

      <!-- the account: signed in only -->
      <template v-if="account">
        <h2 class="section">{{ t('settings.account') }}</h2>
        <div class="card account">
          <p class="hint">{{ t('profile.privacy') }}</p>
          <div class="row-actions wide">
            <button class="btn" type="button" @click="leave"><Icon name="logout" /> {{ t('profile.signOut') }}</button>
            <button class="btn danger" type="button" @click="askDelete"><Icon name="trash" /> {{ t('profile.deleteAccount') }}</button>
          </div>
        </div>
      </template>

      <p class="privacy-link"><RouterLink to="/privacy">{{ t('profile.privacyLink') }}</RouterLink></p>
    </div>

    <ActionSheet :open="deleteOpen" :title="t('profile.deleteTitle')" @close="deleteOpen = false">
      <p class="hint">{{ t('profile.deleteText') }}</p>
      <p v-if="deleteError" class="error" role="alert">{{ deleteError }}</p>
      <div class="row-actions wide">
        <button class="btn" type="button" @click="deleteOpen = false">{{ t('common.cancel') }}</button>
        <button class="btn danger solid" type="button" :disabled="deleting" @click="confirmDelete">
          <Icon v-if="deleting" name="spinner" />
          {{ deleting ? t('profile.deleting') : t('profile.deleteConfirm') }}
        </button>
      </div>
    </ActionSheet>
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
  font-weight: 600;
  cursor: pointer;
}

.back-icon {
  width: 18px;
  height: 18px;
  transform: rotate(180deg);
}

h1 {
  margin: 6px 4px 12px;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.card {
  margin: 0;
  padding: 14px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
}

.section {
  margin: 22px 4px 10px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.hint {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ink-soft);
}

.error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 12px;
  background: var(--red-soft);
  color: var(--red-dark);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}

.btn svg {
  width: 18px;
  height: 18px;
}

.btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.btn.danger {
  color: var(--red-dark);
}

.btn.danger.solid {
  background: var(--red);
  border-color: color-mix(in srgb, var(--red) 82%, #000);
  color: #fff;
}

.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* long labels (delete for good): one button per line on phones */
.row-actions.wide .btn {
  flex: 1 1 220px;
}

.account {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ---- theme and languages ---- */
.list {
  padding: 0;
  overflow: hidden;
}

.option {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 8px 14px;
  border: 0;
  background: none;
  text-align: left;
}

.option + .option {
  border-top: 1px solid var(--line);
}

.option:hover,
.option:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.option-label {
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
}

.radio {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1px solid var(--line-dark);
  color: #fff;
}

.radio.on {
  border-color: var(--blue);
  background: var(--blue);
}

.radio svg {
  width: 15px;
  height: 15px;
  stroke-width: 3;
}

.privacy-link {
  margin: 14px 4px 0;
  font-size: 13px;
  font-weight: 600;
}

.privacy-link a {
  color: var(--ink-mute);
}

@media (min-width: 768px) {
  .inner {
    padding-top: 24px;
  }
}
</style>
