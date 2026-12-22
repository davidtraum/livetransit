<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatTime } from '@/lib/clock'
import { reducedMotion } from '@/lib/motion'
import DelayChip from '../DelayChip.vue'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import CoachBubble from './CoachBubble.vue'
import TapHint from './TapHint.vue'
import { useCelebration } from './demo'

/**
 * The chat on board, in small: on a late train the others complain one after
 * the other, a tap on the field writes your answer, "Send" sends it, and
 * someone answers back. Looks like the real chat sheet (ChatSheet.vue).
 */
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useI18n()

/** the others on board; their names are translated (onboarding.chat.people.*) */
type Person = 'a' | 'b' | 'c'
/** what is written; translated as onboarding.chat.messages.* */
type Text = 'stuck' | 'reason' | 'connection' | 'mine' | 'reply'

const PEOPLE: Record<Person, { color: string; level: number | null }> = {
  a: { color: '#b8620f', level: 7 },
  b: { color: '#2f5fb0', level: 3 },
  c: { color: '#a8467a', level: null },
}

/** what the others write before it is your turn, then the answer to yours */
const SCRIPT: { from: Person; text: Text }[] = [
  { from: 'a', text: 'stuck' },
  { from: 'b', text: 'reason' },
  { from: 'c', text: 'connection' },
]
const REPLY: { from: Person; text: Text } = { from: 'b', text: 'reply' }
/** the train is this late, as the header shows it */
const DELAY = 12 * 60

interface Message {
  id: number
  /** null = you */
  from: Person | null
  text: Text
  time: number
}

const name = (p: Person) => t(`onboarding.chat.people.${p}`)
const initial = (p: Person) => Array.from(name(p))[0] ?? ''

// ---- the conversation ----
type Stage = 'watching' | 'ready' | 'writing' | 'written' | 'sent'
const stage = ref<Stage>('watching')
const messages = ref<Message[]>([])
const typingFrom = ref<Person | null>(null)
/** letters of your message typed so far */
const typed = ref(0)
const draft = computed(() =>
  Array.from(t('onboarding.chat.messages.mine'))
    .slice(0, typed.value)
    .join(''),
)

let queue: { from: Person; text: Text }[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let busy = false
let nextId = 0

const minute = () => Math.floor(Date.now() / 60_000) * 60

function push(from: Person | null, text: Text) {
  messages.value.push({ id: nextId++, from, text, time: minute() })
  // the others are through: your turn
  if (stage.value === 'watching' && !queue.length) stage.value = 'ready'
}

/** the next one in line "types" for a moment, then the message appears */
function pump() {
  if (busy) return
  const next = queue.shift()
  if (!next) return
  busy = true
  timer = setTimeout(() => {
    typingFrom.value = next.from
    timer = setTimeout(() => {
      typingFrom.value = null
      busy = false
      push(next.from, next.text)
      pump()
    }, 1100)
  }, 650)
}

/** everything still waiting shows up at once (a tap on the field skips ahead) */
function flush() {
  clearTimeout(timer)
  busy = false
  typingFrom.value = null
  for (const m of queue.splice(0)) push(m.from, m.text)
}

function write() {
  if (stage.value !== 'watching' && stage.value !== 'ready') return
  flush()
  stage.value = 'writing'
  typed.value = 0
  const total = Array.from(t('onboarding.chat.messages.mine')).length
  if (reducedMotion()) {
    typed.value = total
    stage.value = 'written'
    return
  }
  const type = () => {
    typed.value += 1
    if (typed.value < total) timer = setTimeout(type, 32)
    else stage.value = 'written'
  }
  timer = setTimeout(type, 200)
}

function send() {
  if (stage.value !== 'written') return
  typed.value = 0
  push(null, 'mine')
  stage.value = 'sent'
  great.celebrate()
  emit('done')
  queue.push(REPLY)
  if (reducedMotion()) flush()
  else pump()
}

const great = useCelebration()
const bubble = computed(() => {
  switch (stage.value) {
    case 'ready':
      return t('onboarding.chat.hintField')
    case 'written':
      return t('onboarding.chat.hintSend')
    case 'sent':
      return great.shown.value ? t('onboarding.great') : null
    default:
      return null
  }
})

watch(
  () => props.active,
  (active) => {
    clearTimeout(timer)
    busy = false
    typingFrom.value = null
    if (!active) return
    // a fresh conversation each time the slide comes back
    messages.value = []
    typed.value = 0
    stage.value = 'watching'
    great.reset()
    queue = [...SCRIPT]
    if (reducedMotion()) flush()
    else pump()
  },
  { immediate: true },
)

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="chat-demo">
    <CoachBubble :text="bubble" :success="stage === 'sent'" />

    <svg class="map" viewBox="0 0 300 120" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <rect x="-300" y="-300" width="900" height="700" style="fill: var(--map-land)" />
      <path d="M-200 -100 H70 C90 10 70 36 34 40 S-60 50 -200 30 Z" style="fill: var(--map-park)" />
      <path class="river" d="M226 -200 C214 -40 200 40 222 80 S286 150 262 196" />
      <g class="streets">
        <path d="M-200 60 L500 32" />
        <path d="M58 -200 L112 500" />
        <path d="M196 -200 L176 500" />
      </g>
    </svg>

    <section class="sheet">
      <span class="handle" />
      <header>
        <LineBadge mode="regional" line="RE5" />
        <div class="title">
          <div class="headline">{{ t('chat.title') }}</div>
          <div class="sub">→ {{ t('onboarding.places.central') }}</div>
        </div>
        <DelayChip :delay="DELAY" />
      </header>

      <TransitionGroup tag="ol" name="msg" class="messages" aria-live="polite">
        <li v-for="m in messages" :key="m.id" class="msg" :class="{ mine: !m.from }">
          <span v-if="m.from" class="avatar" :style="{ background: PEOPLE[m.from].color }" aria-hidden="true">
            {{ initial(m.from) }}
          </span>
          <span class="msg-body">
            <span v-if="m.from" class="who">
              <span class="who-name" :style="{ '--name': PEOPLE[m.from].color }">{{ name(m.from) }}</span>
              <span v-if="PEOPLE[m.from].level" class="lvl">{{ t('profile.level', { level: PEOPLE[m.from].level }) }}</span>
            </span>
            <span class="bubble">
              <span class="text">{{ t(`onboarding.chat.messages.${m.text}`) }}</span>
              <time class="time">{{ formatTime(m.time) }}</time>
            </span>
          </span>
        </li>
        <li v-if="typingFrom" key="typing" class="msg typing" :aria-label="t('onboarding.chat.typing', { name: name(typingFrom) })">
          <span class="avatar" :style="{ background: PEOPLE[typingFrom].color }" aria-hidden="true">{{ initial(typingFrom) }}</span>
          <span class="bubble dots" aria-hidden="true"><span /><span /><span /></span>
        </li>
      </TransitionGroup>

      <div class="composer">
        <button class="field" :class="{ focused: stage === 'writing' || stage === 'written' }" type="button" :aria-label="t('chat.placeholder')" @click="write">
          <span class="draft" :class="{ empty: !draft }">
            {{ draft || t('chat.placeholder') }}<span v-if="stage === 'writing'" class="caret" />
          </span>
          <TapHint v-if="stage === 'ready'" class="hint-field" />
        </button>
        <button class="send" type="button" :disabled="stage !== 'written'" :aria-label="t('chat.send')" @click="send">
          <Icon name="send" />
          <TapHint v-if="stage === 'written'" class="hint-send" />
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.chat-demo {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.map {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.river {
  fill: none;
  stroke: var(--map-water);
  stroke-width: 16;
  stroke-linecap: round;
}

.streets path {
  fill: none;
  stroke: var(--map-street);
  stroke-width: 6;
  stroke-linecap: round;
}

/* ---- the chat sheet, pulled up over the map ---- */
.sheet {
  position: absolute;
  top: 56px;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  padding: 0 12px 12px;
  border-radius: 18px 18px 0 0;
  border: 1px solid var(--line);
  border-bottom: 0;
  background: var(--surface);
  box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.1);
}

.handle {
  display: block;
  flex-shrink: 0;
  width: 40px;
  height: 5px;
  margin: 8px auto 4px;
  border-radius: 999px;
  background: var(--line);
}

header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 0 8px;
  flex-shrink: 0;
}

.title {
  flex: 1;
  min-width: 0;
}

.headline {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
}

.sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

/* ---- messages: the newest at the bottom, older ones slide up and out ---- */
.messages {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  margin: 0 -12px;
  padding: 0 12px 10px;
  overflow: hidden;
  list-style: none;
  /* older messages fade out under the header instead of being cut off */
  -webkit-mask-image: linear-gradient(to bottom, transparent, #000 28px);
  mask-image: linear-gradient(to bottom, transparent, #000 28px);
}

.msg {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  max-width: 90%;
  margin-top: 8px;
  flex-shrink: 0;
}

.msg.mine {
  align-self: flex-end;
}

.avatar {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  /* level with the bubble, below the name */
  margin-top: 16px;
  border-radius: 50%;
  color: #fff;
  font-size: 13px;
  font-weight: 700;
}

.typing .avatar {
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
  margin: 0 0 1px 8px;
}

.who-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 700;
  color: color-mix(in srgb, var(--name) var(--name-mix), #fff);
}

.lvl {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--yellow) 25%, transparent);
  color: var(--yellow-dark);
  font-size: 10px;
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
  padding: 5px 10px 4px;
  border-radius: 16px 16px 16px 6px;
  border: 1px solid var(--line);
  background: var(--surface-soft);
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.3;
}

.mine .bubble {
  border-radius: 16px 16px 6px 16px;
  border-color: color-mix(in srgb, var(--green) 77%, #000);
  background: var(--green);
  color: #fff;
}

.text {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}

.time {
  margin-left: auto;
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-mute);
}

.mine .time {
  color: rgb(255 255 255 / 0.8);
}

.dots {
  gap: 4px;
  align-items: center;
  padding: 9px 12px;
}

.dots span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ink-mute);
  animation: dot 1.1s ease-in-out infinite;
}

.dots span:nth-child(2) {
  animation-delay: 0.15s;
}

.dots span:nth-child(3) {
  animation-delay: 0.3s;
}

.msg-enter-active {
  transition:
    opacity 220ms ease,
    transform 360ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.msg-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.9);
}

.msg.mine.msg-enter-from {
  transform-origin: right bottom;
}

/* out of the flow at once, so the others move up smoothly */
.msg-leave-active {
  position: absolute;
  visibility: hidden;
}

.msg-move {
  transition: transform 300ms ease;
}

/* ---- composer ---- */
.composer {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.field {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 6px 12px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface-soft);
  color: var(--ink);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.3;
  text-align: left;
  transition:
    border-color 120ms ease,
    background 120ms ease;
}

.field.focused {
  border-color: var(--blue);
  background: var(--surface);
}

.draft {
  min-width: 0;
  overflow-wrap: anywhere;
}

.draft.empty {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-mute);
}

.caret {
  display: inline-block;
  width: 2px;
  height: 1.1em;
  margin-left: 1px;
  vertical-align: text-bottom;
  border-radius: 1px;
  background: var(--blue);
  animation: caret 1s steps(1) infinite;
}

.hint-field {
  left: 62%;
  top: 58%;
}

.send {
  position: relative;
  display: grid;
  place-items: center;
  width: 48px;
  min-height: 44px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 14px;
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
  width: 20px;
  height: 20px;
}

.hint-send {
  left: 50%;
  top: 56%;
}

@keyframes dot {
  0%,
  60%,
  100% {
    transform: none;
    opacity: 0.5;
  }
  30% {
    transform: translateY(-4px);
    opacity: 1;
  }
}

@keyframes caret {
  50% {
    opacity: 0;
  }
}
</style>
