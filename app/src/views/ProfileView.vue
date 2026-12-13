<script setup lang="ts">
import { CHAT, cleanName } from '@shared/chat'
import type { RideRecord } from '@shared/types'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ActionSheet from '@/components/ActionSheet.vue'
import Avatar from '@/components/Avatar.vue'
import Icon from '@/components/Icon.vue'
import LineBadge from '@/components/LineBadge.vue'
import {
  account,
  accountLevel,
  accountReady,
  authConfig,
  authConfigFailed,
  changePicture,
  deleteAccount,
  loadAuthConfig,
  refreshAccount,
  rename,
  signIn,
  signOut,
  usePictureSource,
  type ChangeResult,
} from '@/composables/useAccount'
import { chatName } from '@/composables/useChat'
import { currentLocale, languageChoice, setLanguage, type LanguageChoice } from '@/i18n'
import { LOCALES } from '@/i18n/detect'
import { formatDay, formatDuration, formatTime } from '@/lib/clock'
import { isCancelled, isNativeApp, nativeGoogleSignIn, renderGoogleButton } from '@/lib/google'

/** Third tab: sign-in with Google, profile (name, picture), level, rides, language and the account itself. */
const { t } = useI18n()

onMounted(() => {
  void refreshAccount()
  void loadAuthConfig()
})

/* ---- sign-in ---- */

const native = isNativeApp()
const gsiButton = ref<HTMLElement>()
const signingIn = ref(false)
const signInError = ref<string | null>(null)
const configLoading = computed(() => !authConfig.value && !authConfigFailed.value)
const clientId = computed(() => authConfig.value?.googleClientId ?? null)

async function finishSignIn(credential: string) {
  signingIn.value = true
  signInError.value = null
  const result = await signIn(credential, chatName.value)
  signingIn.value = false
  if (result !== 'ok') signInError.value = t('profile.signInFailed')
}

async function signInNative() {
  const config = authConfig.value
  if (!config || signingIn.value) return
  signInError.value = null
  let credential: string
  try {
    credential = await nativeGoogleSignIn(config)
  } catch (e) {
    if (!isCancelled(e)) signInError.value = t('profile.signInFailed')
    return
  }
  await finishSignIn(credential)
}

/** Google's script for the button could not be loaded (offline, blocked) */
const gsiFailed = ref(false)
const gsiAttempt = ref(0)

// Google draws its own button on the web, in the app language
watch(
  [gsiButton, clientId, () => currentLocale(), gsiAttempt],
  async ([el, id, locale]) => {
    if (!el || !id || native) return
    try {
      await renderGoogleButton(el, id, (credential) => void finishSignIn(credential), { locale, width: el.clientWidth || 320 })
      gsiFailed.value = false
    } catch {
      gsiFailed.value = true
    }
  },
  { flush: 'post' },
)

function retryConfig() {
  authConfigFailed.value = false
  gsiFailed.value = false
  gsiAttempt.value++
  void loadAuthConfig()
}

/* ---- name ---- */

const editingName = ref(false)
const nameDraft = ref('')
const nameBusy = ref(false)
const nameError = ref<string | null>(null)
const nameInput = ref<HTMLInputElement>()

async function editName() {
  nameDraft.value = account.value?.profile.name ?? ''
  nameError.value = null
  editingName.value = true
  await nextTick()
  nameInput.value?.focus()
}

function changeError(result: Exclude<ChangeResult, 'ok'>, invalid: string, rejected: string): string {
  switch (result) {
    case 'invalid':
      return invalid
    case 'rejected':
      return rejected
    case 'rate-limited':
      return t('chat.errors.rateLimited')
    case 'failed':
      return t('profile.errors.failed')
  }
}

async function saveName() {
  if (nameBusy.value) return
  if (!cleanName(nameDraft.value)) {
    nameError.value = t('chat.errors.nameInvalid')
    return
  }
  nameBusy.value = true
  nameError.value = null
  const result = await rename(nameDraft.value)
  nameBusy.value = false
  if (result === 'ok') editingName.value = false
  else nameError.value = changeError(result, t('chat.errors.nameInvalid'), t('chat.errors.nameRejected'))
}

/* ---- picture ---- */

const pictureOpen = ref(false)
const pictureBusy = ref(false)
const pictureError = ref<string | null>(null)
const fileInput = ref<HTMLInputElement>()

function openPicture() {
  pictureError.value = null
  pictureOpen.value = true
}

async function pictureChange(run: () => Promise<ChangeResult>) {
  pictureBusy.value = true
  pictureError.value = null
  const result = await run()
  pictureBusy.value = false
  if (result === 'ok') pictureOpen.value = false
  else pictureError.value = changeError(result, t('profile.errors.pictureInvalid'), t('profile.errors.pictureInvalid'))
}

function onFile() {
  const input = fileInput.value
  const file = input?.files?.[0]
  if (input) input.value = ''
  if (file) void pictureChange(() => changePicture(file))
}

/* ---- level & rides ---- */

const progress = computed(() => {
  const l = accountLevel.value
  return `${Math.round((100 * l.current) / Math.max(1, l.span))}%`
})

/** Counted like the points: only whole minutes. */
const wholeMinutes = (seconds: number) => Math.floor(seconds / 60) * 60

/** Rides grouped by the day they started, newest first. */
const rideDays = computed(() => {
  const days: { day: string; rides: RideRecord[] }[] = []
  for (const ride of account.value?.rides ?? []) {
    const day = formatDay(ride.startedAt)
    const last = days.at(-1)
    if (last?.day === day) last.rides.push(ride)
    else days.push({ day, rides: [ride] })
  }
  return days
})

/* ---- language ---- */

const languages = computed(() => [
  { id: 'auto' as LanguageChoice, label: t('profile.languageAuto'), lang: undefined },
  ...LOCALES.map((l) => ({ id: l as LanguageChoice, label: t(`profile.languages.${l}`), lang: l })),
])

/* ---- account ---- */

const deleteOpen = ref(false)
const deleting = ref(false)
const deleteError = ref<string | null>(null)

function askDelete() {
  deleteError.value = null
  deleteOpen.value = true
}

async function confirmDelete() {
  if (deleting.value) return
  deleting.value = true
  const ok = await deleteAccount()
  deleting.value = false
  if (ok) deleteOpen.value = false
  else deleteError.value = t('profile.errors.deleteFailed')
}
</script>

<template>
  <section class="page" :aria-label="t('profile.title')">
    <div class="inner">
      <h1>{{ t('profile.title') }}</h1>

      <!-- signed out: sign in with Google -->
      <div v-if="accountReady && !account" class="card signin">
        <span class="signin-icon"><Icon name="person" /></span>
        <h2>{{ t('profile.signInTitle') }}</h2>
        <p class="lead">{{ t('profile.signInText') }}</p>

        <Icon v-if="configLoading" name="spinner" class="loading" />
        <p v-else-if="authConfigFailed || gsiFailed" class="error">
          {{ t('profile.configFailed') }}
          <button type="button" class="link" @click="retryConfig">{{ t('profile.retry') }}</button>
        </p>
        <p v-else-if="!clientId" class="muted">{{ t('profile.notConfigured') }}</p>
        <template v-else>
          <button v-if="native" class="btn google" type="button" :disabled="signingIn" @click="signInNative">
            <svg viewBox="0 0 48 48" aria-hidden="true" class="g-logo">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            {{ t('profile.signInGoogle') }}
          </button>
          <div v-else ref="gsiButton" class="gsi" />
        </template>
        <p v-if="signingIn" class="muted busy"><Icon name="spinner" /> {{ t('profile.signingIn') }}</p>
        <p v-if="signInError" class="error" role="alert">{{ signInError }}</p>
      </div>

      <template v-else-if="account">
        <!-- who you are in the chat -->
        <div class="card me" :class="{ editing: editingName }">
          <button class="picture-btn" type="button" :aria-label="t('profile.changePicture')" @click="openPicture">
            <Avatar :picture="account.profile.picture" :name="account.profile.name" :size="84" />
            <span class="picture-edit"><Icon name="camera" /></span>
          </button>
          <div class="who">
            <form v-if="editingName" class="name-form" novalidate @submit.prevent="saveName">
              <input
                ref="nameInput"
                v-model="nameDraft"
                class="field"
                type="text"
                :maxlength="CHAT.maxName * 2"
                autocomplete="nickname"
                autocapitalize="words"
                enterkeyhint="done"
                :aria-label="t('profile.name')"
                :aria-invalid="!!nameError"
                :placeholder="t('chat.namePlaceholder')"
              />
              <p class="hint">{{ t('profile.nameHint') }}</p>
              <p v-if="nameError" class="error" role="alert">{{ nameError }}</p>
              <div class="row-actions">
                <button class="btn small" type="button" @click="editingName = false">{{ t('common.cancel') }}</button>
                <button class="btn btn-primary small" type="submit" :disabled="nameBusy || !nameDraft.trim()">
                  <Icon v-if="nameBusy" name="spinner" />
                  {{ nameBusy ? t('chat.checking') : t('profile.save') }}
                </button>
              </div>
            </form>
            <template v-else>
              <div class="name-row">
                <span class="name" :class="{ empty: !account.profile.name }">{{ account.profile.name ?? t('profile.noName') }}</span>
                <button class="edit" type="button" :aria-label="t('profile.editName')" :title="t('profile.editName')" @click="editName">
                  <Icon name="edit" />
                </button>
              </div>
              <div class="email">
                {{ account.profile.email ? t('profile.signedInAs', { email: account.profile.email }) : t('profile.signedInGoogle') }}
              </div>
            </template>
          </div>
        </div>

        <!-- level -->
        <div class="card level">
          <div class="level-head">
            <span class="level-num" aria-hidden="true">{{ accountLevel.level }}</span>
            <div class="level-text">
              <b>{{ t('profile.level', { level: accountLevel.level }) }}</b>
              <span>{{ t('profile.points', account.points) }}</span>
            </div>
          </div>
          <div
            class="bar"
            role="progressbar"
            :aria-valuenow="accountLevel.current"
            aria-valuemin="0"
            :aria-valuemax="accountLevel.span"
            :aria-label="t('profile.toNextLevel', { n: accountLevel.missing, level: accountLevel.level + 1 }, accountLevel.missing)"
          >
            <span :style="{ width: progress }" />
          </div>
          <p class="next">{{ t('profile.toNextLevel', { n: accountLevel.missing, level: accountLevel.level + 1 }, accountLevel.missing) }}</p>
          <p class="rule">{{ t('profile.pointsRule') }}</p>
        </div>

        <!-- rides -->
        <h2 class="section">{{ t('profile.rides') }}</h2>
        <p v-if="!rideDays.length" class="card empty">{{ t('profile.noRides') }}</p>
        <template v-for="d in rideDays" :key="d.day">
          <h3 class="day">{{ d.day }}</h3>
          <ul class="card list rides">
            <li v-for="r in d.rides" :key="r.id" class="ride">
              <LineBadge :mode="r.mode" :line="r.line" size="sm" />
              <div class="ride-text">
                <span class="ride-title">
                  <template v-if="r.from && r.to">{{ r.from }} → {{ r.to }}</template>
                  <template v-else-if="r.headsign">→ {{ r.headsign }}</template>
                  <template v-else>{{ r.line }}</template>
                </span>
                <span class="ride-meta">
                  {{ formatTime(r.startedAt) }}–{{ formatTime(r.endedAt) }} · {{ formatDuration(wholeMinutes(r.seconds)) }}
                  <span v-if="r.active" class="live">{{ t('profile.rideActive') }}</span>
                </span>
              </div>
              <span class="ride-points">{{ t('profile.ridePoints', r.points) }}</span>
            </li>
          </ul>
        </template>
      </template>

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

      <template v-if="account">
        <h2 class="section">{{ t('profile.account') }}</h2>
        <div class="card account">
          <p class="privacy">{{ t('profile.privacy') }}</p>
          <div class="row-actions wide">
            <button class="btn" type="button" @click="signOut"><Icon name="logout" /> {{ t('profile.signOut') }}</button>
            <button class="btn danger" type="button" @click="askDelete"><Icon name="trash" /> {{ t('profile.deleteAccount') }}</button>
          </div>
        </div>
      </template>

      <p class="privacy-link"><RouterLink to="/datenschutz">{{ t('profile.privacyLink') }}</RouterLink></p>
    </div>

    <input ref="fileInput" class="file" type="file" accept="image/*" tabindex="-1" aria-hidden="true" @change="onFile" />

    <ActionSheet :open="pictureOpen" :title="t('profile.picture')" @close="pictureOpen = false">
      <p class="sheet-hint">{{ t('profile.pictureHint') }}</p>
      <div class="sheet-options">
        <button class="sheet-option" type="button" :disabled="pictureBusy" @click="fileInput?.click()">
          <Icon name="camera" /> {{ t('profile.uploadPicture') }}
        </button>
        <button
          v-if="account?.profile.hasGooglePicture && account.profile.pictureSource !== 'google'"
          class="sheet-option"
          type="button"
          :disabled="pictureBusy"
          @click="pictureChange(() => usePictureSource('google'))"
        >
          <Icon name="image" /> {{ t('profile.googlePicture') }}
        </button>
        <button
          v-if="account && account.profile.pictureSource !== 'none'"
          class="sheet-option"
          type="button"
          :disabled="pictureBusy"
          @click="pictureChange(() => usePictureSource('none'))"
        >
          <Icon name="trash" /> {{ t('profile.removePicture') }}
        </button>
      </div>
      <p v-if="pictureBusy" class="muted busy"><Icon name="spinner" /></p>
      <p v-if="pictureError" class="error" role="alert">{{ pictureError }}</p>
    </ActionSheet>

    <ActionSheet :open="deleteOpen" :title="t('profile.deleteTitle')" @close="deleteOpen = false">
      <p class="sheet-hint">{{ t('profile.deleteText') }}</p>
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

h1 {
  margin: 6px 4px 12px;
  font-size: 26px;
  font-weight: 900;
  letter-spacing: -0.01em;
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

.section {
  margin: 22px 4px 10px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.day {
  margin: 14px 4px 6px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
}

.section + .day {
  margin-top: 0;
}

.error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 12px;
  background: var(--red-soft);
  color: var(--red-dark);
  font-size: 13px;
  font-weight: 800;
  line-height: 1.35;
}

.muted {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
}

.busy {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.busy svg,
.loading {
  width: 22px;
  height: 22px;
  color: var(--ink-mute);
}

.hint,
.sheet-hint {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--ink-soft);
}

.link {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-weight: 900;
  text-decoration: underline;
}

.btn svg {
  width: 18px;
  height: 18px;
}

.btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.btn.small {
  min-height: 42px;
  padding: 0 14px;
  font-size: 13px;
}

.btn.danger {
  color: var(--red-dark);
}

.btn.danger.solid {
  background: var(--red);
  border-color: var(--red-dark);
  color: #fff;
}

.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.row-actions .btn {
  flex: 1 1 140px;
}

/* long labels (delete for good): one button per line on phones */
.row-actions.wide .btn {
  flex-basis: 220px;
}

/* ---- sign-in ---- */
.signin {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 22px 18px;
  text-align: center;
}

.signin h2 {
  margin: 0;
  font-size: 21px;
  font-weight: 900;
}

.lead {
  margin: 0;
  max-width: 440px;
  font-weight: 700;
  line-height: 1.45;
  color: var(--ink-soft);
}

.signin-icon {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 22px;
  background: var(--blue-soft);
  color: var(--blue-dark);
}

.signin-icon svg {
  width: 34px;
  height: 34px;
}

.gsi {
  display: flex;
  justify-content: center;
  width: 100%;
  max-width: 340px;
  min-height: 44px;
}


.google {
  width: 100%;
  max-width: 340px;
  text-transform: none;
  letter-spacing: 0;
  color: var(--ink);
}

.g-logo {
  width: 20px;
  height: 20px;
}

/* ---- profile ---- */
.me {
  display: flex;
  align-items: center;
  gap: 16px;
}

.picture-btn {
  position: relative;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
}

.picture-btn:focus-visible {
  outline: 3px solid var(--blue-soft);
  outline-offset: 3px;
}

.picture-edit {
  position: absolute;
  right: -2px;
  bottom: -2px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 2px solid var(--line);
  border-bottom-width: 3px;
  background: var(--surface);
  color: var(--ink-soft);
}

.picture-edit svg {
  width: 17px;
  height: 17px;
}

.who {
  flex: 1;
  min-width: 0;
}

/* the name form gets the whole width */
.me.editing {
  flex-wrap: wrap;
}

.me.editing .who {
  flex-basis: 100%;
}

.name-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 22px;
  font-weight: 900;
}

.name.empty {
  color: var(--ink-mute);
}

.edit {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border: 0;
  border-radius: 12px;
  background: none;
  color: var(--ink-soft);
}

.edit:hover,
.edit:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.edit svg {
  width: 18px;
  height: 18px;
}

.email {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
}

.name-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field {
  width: 100%;
  min-width: 0;
  height: 46px;
  padding: 0 12px;
  border-radius: var(--radius);
  border: 2px solid var(--line);
  background: var(--surface-soft);
  /* 16px keeps iOS from zooming in on focus */
  font-size: 16px;
  font-weight: 800;
  outline: none;
}

.field:focus {
  border-color: var(--blue);
  background: var(--surface);
}

/* ---- level ---- */
.level-head {
  display: flex;
  align-items: center;
  gap: 14px;
}

.level-num {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 3px solid var(--yellow-dark);
  border-bottom-width: 5px;
  background: var(--yellow);
  color: #fff;
  font-size: 24px;
  font-weight: 900;
  text-shadow: 0 1px 0 var(--yellow-dark);
}

.level-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.level-text b {
  font-size: 20px;
  font-weight: 900;
}

.level-text span {
  font-size: 14px;
  font-weight: 800;
  color: var(--ink-soft);
}

.bar {
  height: 14px;
  margin-top: 14px;
  border-radius: 999px;
  background: var(--surface-soft);
  border: 2px solid var(--line);
  overflow: hidden;
}

.bar span {
  display: block;
  height: 100%;
  min-width: 6px;
  border-radius: 999px;
  background: var(--yellow);
  transition: width 400ms ease;
}

.next {
  margin: 8px 0 0;
  font-size: 14px;
  font-weight: 800;
}

.rule {
  margin: 4px 0 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--ink-soft);
}

/* ---- lists (rides, languages) ---- */
.list {
  padding: 0;
  list-style: none;
  overflow: hidden;
}

.empty {
  font-weight: 700;
  line-height: 1.45;
  color: var(--ink-soft);
}

.ride {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 14px;
}

.ride + .ride {
  border-top: 2px solid var(--line);
}

.ride-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.ride-title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow-wrap: anywhere;
  font-size: 15px;
  font-weight: 800;
  line-height: 1.3;
}

.ride-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.live {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--green-soft);
  color: var(--green-dark);
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
}

.ride-points {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--yellow) 22%, transparent);
  color: var(--yellow-dark);
  font-size: 13px;
  font-weight: 900;
  white-space: nowrap;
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
  border-top: 2px solid var(--line);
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
  font-weight: 800;
}

.radio {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 2px solid var(--line-dark);
  color: #fff;
}

.radio.on {
  border-color: var(--blue-dark);
  background: var(--blue);
}

.radio svg {
  width: 15px;
  height: 15px;
  stroke-width: 3.4;
}

.account {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.privacy {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.45;
  color: var(--ink-soft);
}

.privacy-link {
  margin: 14px 4px 0;
  font-size: 13px;
  font-weight: 800;
}

.privacy-link a {
  color: var(--ink-mute);
}

.file {
  display: none;
}

/* ---- picture sheet ---- */
.sheet-options {
  display: flex;
  flex-direction: column;
  border-top: 2px solid var(--line);
  margin: 0 -16px;
}

.sheet-option {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 54px;
  padding: 8px 18px;
  border: 0;
  border-bottom: 2px solid var(--line);
  background: none;
  font-size: 16px;
  font-weight: 800;
  text-align: left;
}

.sheet-option:hover,
.sheet-option:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.sheet-option svg {
  width: 22px;
  height: 22px;
  color: var(--ink-soft);
}

.sheet-option:disabled {
  opacity: 0.5;
}

@media (min-width: 768px) {
  .inner {
    padding-top: 24px;
  }
}
</style>
