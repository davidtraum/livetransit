#!/usr/bin/env node
/**
 * Saves the store screenshots as PNG files, at exactly the size each store asks
 * for: every format × language × scene by default, or a part of them.
 *
 *   npm run screenshots
 *   npm run screenshots -- --format iphone-6.9,ipad-13 --lang de --scene chat
 *
 * Writes store-screenshots/<store>/<format>/<lang>/<n>-<scene>.png (24-bit, no alpha). Uses the dev
 * server if one runs (npm run dev), otherwise starts its own. Needs Playwright's
 * Chromium once: npx playwright install chromium (another Chromium: CHROMIUM_PATH=…).
 * The map loads from tiles.openfreemap.org, so this needs the internet.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { FORMATS, SCENES } from '../../app/src/screenshots/formats.ts'
import { withoutAlpha } from './png.mjs'

const LANGS = ['de', 'en', 'pl', 'it']
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const APP = join(ROOT, 'app')

const { values: args } = parseArgs({
  options: {
    format: { type: 'string', default: 'all' },
    lang: { type: 'string', default: 'all' },
    scene: { type: 'string', default: 'all' },
    out: { type: 'string', default: join(ROOT, 'store-screenshots') },
    url: { type: 'string', default: 'http://localhost:5173' },
    /** screenshots rendered at the same time */
    parallel: { type: 'string', default: '3' },
  },
})

function pick(arg, all, what) {
  if (arg === 'all') return all
  const wanted = arg.split(',').map((s) => s.trim())
  const unknown = wanted.filter((w) => !all.includes(w))
  if (unknown.length) throw new Error(`unknown ${what}: ${unknown.join(', ')} (known: ${all.join(', ')})`)
  return all.filter((a) => wanted.includes(a))
}

const formats = pick(args.format, FORMATS.map((f) => f.id), 'format').map((id) => FORMATS.find((f) => f.id === id))
const langs = pick(args.lang, LANGS, 'language')
const scenes = pick(args.scene, [...SCENES], 'scene')

/** The dev server that runs anyway, or one of our own. */
async function server() {
  try {
    const res = await fetch(`${args.url}/screenshots.html`, { signal: AbortSignal.timeout(1500) })
    if (res.ok && (await res.text()).includes('src/screenshots/generator.ts')) return { url: args.url, close: async () => {} }
  } catch {
    /* none running */
  }
  const vite = await createServer({ root: APP, configFile: join(APP, 'vite.config.ts'), logLevel: 'warn', server: { port: 5199 } })
  await vite.listen()
  return { url: vite.resolvedUrls.local[0].replace(/\/$/, ''), close: () => vite.close() }
}

const { url, close } = await server()
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})

const jobs = formats.flatMap((format) => langs.flatMap((lang) => scenes.map((scene) => ({ format, lang, scene }))))
let done = 0
let failed = 0

async function shoot({ format, lang, scene }) {
  const dir = join(args.out, format.store, format.id, lang)
  const file = join(dir, `${SCENES.indexOf(scene) + 1}-${scene}.png`)
  const context = await browser.newContext({
    viewport: { width: format.width / format.scale, height: format.height / format.scale },
    deviceScaleFactor: format.scale,
    // the times in the app are those of the recorded city
    timezoneId: 'Europe/Berlin',
    locale: lang,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(`${url}/screenshots.html?${new URLSearchParams({ format: format.id, lang, scene })}`)
    await page.waitForLoadState('networkidle', { timeout: 60_000 })
    // the sheets slide in and the map draws its last tiles
    await page.waitForTimeout(2500)
    await mkdir(dir, { recursive: true })
    // the stores want no alpha channel
    await writeFile(file, withoutAlpha(await page.screenshot({ caret: 'hide' })))
    if (errors.length) console.warn(`  ${file}: ${errors.join('; ')}`)
    done++
    console.log(`[${done + failed}/${jobs.length}] ${file.slice(ROOT.length)}`)
  } catch (e) {
    failed++
    console.error(`[${done + failed}/${jobs.length}] ${format.id} ${lang} ${scene} failed: ${e.message}`)
  } finally {
    await context.close()
  }
}

if (args.format === 'all' && args.lang === 'all' && args.scene === 'all') await rm(args.out, { recursive: true, force: true })
const queue = [...jobs]
await Promise.all(
  Array.from({ length: Math.max(1, Number(args.parallel) || 1) }, async () => {
    while (queue.length) await shoot(queue.shift())
  }),
)

await browser.close()
await close()
console.log(`${done} screenshots in ${args.out}${failed ? `, ${failed} failed` : ''}`)
process.exit(failed ? 1 : 0)
