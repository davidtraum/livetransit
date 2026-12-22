<script setup lang="ts">
import { CHAT, charCount, cleanName, cleanText } from '@shared/chat'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  chatGps,
  chatMessages,
  chatName,
  chatOpen,
  chatReady,
  chooseName,
  myAuthor,
  sendMessage,
  type NameResult,
  type SendResult,
} from '@/composables/useChat'
import { account, accountLevel } from '@/composables/useAccount'
import { checkin } from '@/composables/useCheckin'
import { isDesktop } from '@/composables/useLayout'
import { onBack } from '@/lib/back'
import { formatTime } from '@/lib/clock'
import Avatar from './Avatar.vue'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'
import MapSheet from './MapSheet.vue'

/**
 * Chat with the others checked in on the same vehicle. Signed in, you write
 * with the name, picture and level of your profile; otherwise it asks for a
 * display name the first time.
 */
const { t } = useI18n()
const router = useRouter()
const expanded = ref(true)
const list = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const nameInput = ref<HTMLInputElement>()

const draft = ref('')
const sending = ref(false)
const notice = ref<string | null>(null)

const editingName = ref(false)
const nameDraft = ref('')
const nameBusy = ref(false)
const nameError = ref<string | null>(null)

const signedIn = computed(() => !!account.value)
const askName = computed(() => chatReady.value && !signedIn.value && (!chatName.value || editingName.value))
const remaining = computed(() => CHAT.maxText - charCount(draft.value.trim()))
const canSend = computed(() => !sending.value && cleanText(draft.value) !== null)

function errorText(result: Exclude<SendResult | NameResult, 'sent' | 'ok' | 'invalid' | 'rejected'>): string {
  switch (result) {
    case 'name-rejected':
      return t('chat.errors.nameRejectedLater')
    case 'profile-name-rejected':
      return t('chat.errors.profileNameRejected')
    case 'no-profile-name':
      return t('chat.errors.noProfileName')
    case 'rate-limited':
      return t('chat.errors.rateLimited')
    case 'failed':
      return t('chat.errors.failed')
  }
}

async function send() {
  if (!canSend.value) return
  sending.value = true
  notice.value = null
  const result = await sendMessage(draft.value)
  sending.value = false
  if (result === 'sent') {
    draft.value = ''
    void scrollToEnd(true)
    return
  }
  if (result === 'name-rejected') {
    // the name form takes over; the message waits in the field until a new name is accepted
    nameDraft.value = ''
    nameError.value = errorText(result)
    return
  }
  if (result === 'invalid') notice.value = t('chat.errors.textInvalid', { max: CHAT.maxText })
  else if (result === 'rejected') notice.value = t('chat.errors.rejected')
  else notice.value = errorText(result)
}

function editName() {
  nameDraft.value = chatName.value ?? ''
  nameError.value = null
  editingName.value = true
}

async function saveName() {
  if (nameBusy.value) return
  if (!cleanName(nameDraft.value)) {
    nameError.value = t('chat.errors.nameInvalid')
    return
  }
  nameBusy.value = true
  nameError.value = null
  const result = await chooseName(nameDraft.value)
  nameBusy.value = false
  if (result === 'ok') {
    editingName.value = false
    return
  }
  if (result === 'invalid') nameError.value = t('chat.errors.nameInvalid')
  else if (result === 'rejected') nameError.value = t('chat.errors.nameRejected')
  else nameError.value = errorText(result)
}

watch(askName, async (asking) => {
  await nextTick()
  if (asking) nameInput.value?.focus()
  else void scrollToEnd(true)
})

/* ---- message list ---- */

/** same sender as the message before, shortly after: no name above the bubble */
function grouped(i: number): boolean {
  const m = chatMessages.value[i]
  const prev = chatMessages.value[i - 1]
  return !!prev && prev.author === m.author && prev.name === m.name && m.time - prev.time < 300
}

const NAME_COLORS = ['#2f5fb0', '#b3313a', '#2f7d3f', '#b8620f', '#6c4aa6', '#2a72aa', '#a8467a', '#12776b']

/** a steady colour per sender, so names are easy to tell apart (the same as behind their initial) */
function nameColor(author: string): string {
  let h = 0
  for (const ch of author) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return NAME_COLORS[h % NAME_COLORS.length]
}

const openProfile = () => void router.push({ name: 'profile' })

function nearBottom(): boolean {
  const el = list.value
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80
}

/** Shows the newest message: always when asked to, otherwise only if the list was already at the end. */
async function scrollToEnd(force = false) {
  const stick = force || nearBottom()
  await nextTick()
  if (stick && list.value) list.value.scrollTop = list.value.scrollHeight
}

// runs before the DOM update, so `nearBottom` still sees the old list
watch(chatMessages, () => void scrollToEnd())

/* ---- open / close ---- */

/** Back to where the chat was opened (the trip, the map); to the map if it was opened directly. */
function close() {
  const back = (window.history.state as { back?: unknown } | null)?.back
  if (typeof back === 'string') router.back()
  else void router.push({ name: 'home' })
}

let offBack: (() => void) | null = null

onMounted(() => {
  chatOpen.value = true
  offBack = onBack(close)
  void scrollToEnd(true)
  if (askName.value) void nextTick(() => nameInput.value?.focus())
})

onBeforeUnmount(() => {
  chatOpen.value = false
  offBack?.()
})
</script>

<template>
  <MapSheet v-model:expanded="expanded" :label="t('chat.label')" peek="45%" @close="close">
    <template #header>
      <header>
        <LineBadge v-if="checkin" :mode="checkin.mode" :line="checkin.line" size="lg" />
        <span v-else class="mark"><Icon name="chat" /></span>
        <div class="title">
          <div class="headline">{{ t('chat.title') }}</div>
          <div v-if="checkin" class="sub">
            <template v-if="checkin.headsign">→ {{ checkin.headsign }}</template>
            <template v-else>{{ checkin.line }}</template>
          </div>
        </div>
        <button
          v-if="expanded || isDesktop"
          class="icon-btn close"
          type="button"
          :aria-label="t('common.close')"
          @pointerdown.stop
          @click="close"
        >
          <Icon name="close" />
        </button>
      </header>
    </template>

    <div v-if="!checkin" class="state">
      <Icon name="chat" class="state-icon" />
      <p>{{ t('chat.notCheckedIn') }}</p>
      <button class="btn btn-primary" type="button" @click="router.push({ name: 'home' })">{{ t('chat.toMap') }}</button>
    </div>

    <form v-else-if="askName" class="name-form" novalidate @submit.prevent="saveName">
      <h3>{{ t('chat.nameTitle') }}</h3>
      <p class="hint">{{ t('chat.nameHint') }}</p>
      <input
        ref="nameInput"
        v-model="nameDraft"
        class="field"
        type="text"
        :maxlength="CHAT.maxName * 2"
        autocomplete="nickname"
        autocapitalize="words"
        enterkeyhint="done"
        :placeholder="t('chat.namePlaceholder')"
        :aria-label="t('chat.namePlaceholder')"
        :aria-invalid="!!nameError"
        @focus="expanded = true"
      />
      <p v-if="nameError" class="error" role="alert">{{ nameError }}</p>
      <div class="name-actions">
        <button v-if="chatName" class="btn" type="button" @click="editingName = false">{{ t('common.cancel') }}</button>
        <button class="btn btn-primary" type="submit" :disabled="nameBusy || !nameDraft.trim()">
          <Icon v-if="nameBusy" name="spinner" class="btn-icon" />
          {{ nameBusy ? t('chat.checking') : t('chat.nameSave') }}
        </button>
      </div>
    </form>

    <template v-else-if="chatReady">
      <ol ref="list" class="messages" aria-live="polite">
        <li class="rules">
          {{ t('chat.rules') }}
          <span v-if="chatGps" class="legend"><Icon name="pin" /> {{ t('chat.gpsLegend') }}</span>
        </li>
        <li
          v-for="(m, i) in chatMessages"
          :key="m.seq"
          class="msg"
          :class="{ mine: m.author === myAuthor, grouped: grouped(i) }"
        >
          <template v-if="m.author !== myAuthor">
            <Avatar
              v-if="!grouped(i)"
              class="msg-avatar"
              :picture="m.picture"
              :name="m.name"
              :seed="m.author"
              :size="34"
              :label="t('profile.pictureOf', { name: m.name })"
            />
            <span v-else class="msg-avatar" aria-hidden="true" />
          </template>
          <span class="msg-body">
            <span v-if="m.author !== myAuthor && !grouped(i)" class="who">
              <span class="who-name" :style="{ '--name': nameColor(m.author) }">{{ m.name }}</span>
              <span v-if="m.level" class="lvl">{{ t('profile.level', { level: m.level }) }}</span>
              <span
                v-if="chatGps"
                class="gps"
                :class="{ on: chatGps.has(m.author) }"
                role="img"
                :title="t(chatGps.has(m.author) ? 'chat.gpsOn' : 'chat.gpsOff')"
                :aria-label="t(chatGps.has(m.author) ? 'chat.gpsOn' : 'chat.gpsOff')"
              >
                <Icon :name="chatGps.has(m.author) ? 'pin' : 'pin-off'" />
              </span>
            </span>
            <span class="bubble">
              <span class="text">{{ m.text }}</span>
              <time class="time">{{ formatTime(m.time) }}</time>
            </span>
          </span>
        </li>
        <li v-if="!chatMessages.length" class="empty">{{ t('chat.empty') }}</li>
      </ol>

      <p v-if="notice" class="notice" role="alert">{{ notice }}</p>

      <form class="composer" @submit.prevent="send">
        <input
          ref="input"
          v-model="draft"
          class="field"
          type="text"
          :maxlength="CHAT.maxText * 2"
          autocomplete="off"
          enterkeyhint="send"
          :placeholder="t('chat.placeholder')"
          :aria-label="t('chat.placeholder')"
          @focus="expanded = true"
        />
        <span v-if="remaining <= 40" class="count" :class="{ over: remaining < 0 }" aria-hidden="true">{{ remaining }}</span>
        <!-- pointerdown.prevent keeps the keyboard open on phones -->
        <button class="send" type="submit" :disabled="!canSend" :aria-label="t('chat.send')" @pointerdown.prevent>
          <Icon :name="sending ? 'spinner' : 'send'" />
        </button>
      </form>

      <p v-if="account" class="as">
        <Avatar :picture="account.profile.picture" :name="account.profile.name" :size="22" />
        <i18n-t keypath="chat.writingAs" tag="span" scope="global">
          <template #name>
            <b>{{ account.profile.name ?? t('profile.noName') }}</b>
          </template>
        </i18n-t>
        <span class="lvl">{{ t('profile.level', { level: accountLevel.level }) }}</span>
        <button class="link" type="button" @click="openProfile">{{ t('chat.editProfile') }}</button>
      </p>
      <p v-else class="as">
        <i18n-t keypath="chat.writingAs" tag="span" scope="global">
          <template #name>
            <b>{{ chatName }}</b>
          </template>
        </i18n-t>
        <button class="link" type="button" @click="editName">{{ t('chat.changeName') }}</button>
      </p>
      <p v-if="!account" class="as">
        <button class="link soft" type="button" @click="openProfile">{{ t('chat.signInHint') }}</button>
      </p>
    </template>
  </MapSheet>
</template>

<style scoped>
header {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 6px 0 12px;
}

.mark {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  border-radius: var(--radius);
  background: var(--blue-soft);
  color: var(--blue-dark);
}

.mark svg {
  width: 26px;
  height: 26px;
}

.title {
  flex: 1;
  min-width: 0;
}

.headline {
  font-size: 19px;
  font-weight: 700;
  line-height: 1.2;
}

.sub {
  margin-top: 2px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.close svg {
  width: 20px;
  height: 20px;
}

/* ---- not checked in ---- */
.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 12px 8px 4px;
  text-align: center;
  font-weight: 500;
  color: var(--ink-soft);
}

.state p {
  margin: 0;
  line-height: 1.45;
}

.state-icon {
  width: 40px;
  height: 40px;
  color: var(--ink-mute);
}

/* ---- name ---- */
.name-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 4px;
}

.name-form h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.hint {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ink-soft);
}

.field {
  width: 100%;
  min-width: 0;
  height: 48px;
  padding: 0 14px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--surface-soft);
  /* 16px keeps iOS from zooming in on focus */
  font-size: 16px;
  font-weight: 500;
  outline: none;
}

.field:focus {
  border-color: var(--blue);
  background: var(--surface);
}

.error,
.notice {
  margin: 0;
  padding: 8px 10px;
  border-radius: 12px;
  background: var(--red-soft);
  color: var(--red-dark);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}

.name-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.name-actions .btn {
  flex: 1;
}

.name-actions .btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.btn-icon {
  width: 18px;
  height: 18px;
}

/* ---- messages ---- */
.messages {
  list-style: none;
  flex: 1;
  min-height: 120px;
  margin: 0 -16px;
  padding: 2px 16px 10px;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
}

.rules {
  align-self: center;
  max-width: 300px;
  margin: 0 0 12px;
  padding: 6px 12px;
  border-radius: 12px;
  background: var(--surface-soft);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  text-align: center;
  color: var(--ink-soft);
}

.empty {
  margin: auto 0;
  padding: 16px 0;
  text-align: center;
  font-weight: 600;
  color: var(--ink-mute);
}

.msg {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 88%;
  margin-top: 10px;
}

.msg.grouped {
  margin-top: 3px;
}

.msg.mine {
  align-self: flex-end;
}

.msg-avatar {
  width: 34px;
  flex-shrink: 0;
  /* level with the bubble, below the name */
  margin-top: 18px;
}

.msg.grouped .msg-avatar {
  margin-top: 0;
}

.msg-body {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}

.mine .msg-body {
  align-items: flex-end;
}

.who {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  margin: 0 0 2px 10px;
}

.who-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 700;
  color: color-mix(in srgb, var(--name) var(--name-mix), #fff);
}

.legend {
  display: block;
  margin-top: 2px;
}

.legend svg {
  width: 12px;
  height: 12px;
  vertical-align: -1px;
  color: var(--green-dark);
}

.gps {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--ink-mute);
  opacity: 0.55;
}

.gps svg {
  width: 13px;
  height: 13px;
}

.gps.on {
  color: var(--green-dark);
  opacity: 1;
}

.lvl {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--yellow) 25%, transparent);
  color: var(--yellow-dark);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.bubble {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: flex-end;
  column-gap: 8px;
  max-width: 100%;
  padding: 7px 12px 6px;
  border-radius: 16px 16px 16px 4px;
  border: 1px solid var(--line);
  background: var(--surface-soft);
  font-size: 15px;
  font-weight: 500;
  line-height: 1.35;
}

.mine .bubble {
  border-radius: 16px 16px 4px 16px;
  border-color: var(--green);
  background: var(--green);
  color: #fff;
}

.text {
  flex: 1 1 auto;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.time {
  margin-left: auto;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-mute);
}

.mine .time {
  color: rgb(255 255 255 / 0.8);
}

/* ---- composer ---- */
.notice {
  margin-bottom: 8px;
  flex-shrink: 0;
}

.composer {
  position: relative;
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.composer .field {
  flex: 1;
  padding-right: 48px;
}

.count {
  position: absolute;
  right: 66px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--ink-mute);
}

.count.over {
  color: var(--red);
}

.send {
  display: grid;
  place-items: center;
  width: 52px;
  height: 48px;
  flex-shrink: 0;
  padding: 0;
  border-radius: var(--radius);
  border: 1px solid var(--green);
  background: var(--green);
  color: #fff;
  transition:
    filter 120ms ease,
    opacity 120ms ease;
}

.send:active:not(:disabled) {
  filter: brightness(0.95);
}

.send:disabled {
  opacity: 0.45;
  cursor: default;
}

.send svg {
  width: 22px;
  height: 22px;
}

.as {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 2px 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-soft);
  flex-shrink: 0;
  min-width: 0;
}

.as > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.as b {
  color: var(--ink);
  font-weight: 700;
}

.link {
  flex-shrink: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--blue-dark);
  font-size: 12px;
  font-weight: 700;
}

.as + .as {
  margin-top: 4px;
}

.link.soft {
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-soft);
  font-weight: 600;
  text-decoration: underline;
}
</style>
