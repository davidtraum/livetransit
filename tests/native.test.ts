import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../app/src/i18n/detect'
import { LIVE_URL } from '../app/src/lib/liveJourney'
import { MODE_STYLE } from '../app/src/lib/theme'
import { activityState, type LiveCard } from '../shared/live'
import { ACTIVITY_TYPE } from '../worker/src/fcm'

const sampleCard: LiveCard = {
  key: 'k',
  at: 0,
  tone: 'ok',
  head: 'h',
  title: 't',
  text: 'x',
  line: null,
  mode: null,
  timer: null,
  start: 0,
  end: 1,
  parts: [],
  marks: [],
  until: 2,
}

// The iOS permission dialogs take their texts from Info.plist (English, the development region)
// and from <locale>.lproj/InfoPlist.strings; they cannot come from the app's i18n files.
const iosApp = new URL('../app/ios/App/App/', import.meta.url)
const infoPlist = readFileSync(new URL('Info.plist', iosApp), 'utf8')

/** Permission texts in Info.plist: NS…UsageDescription → text. */
function usageDescriptions(plist: string): Map<string, string> {
  return new Map([...plist.matchAll(/<key>(NS\w+UsageDescription)<\/key>\s*<string>([^<]*)<\/string>/g)].map((m) => [m[1], m[2]]))
}

/** "KEY" = "value"; lines of a .strings file (comments skipped). */
function parseStrings(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of text.split('\n')) {
    const m = line.match(/^"(\w+)"\s*=\s*"((?:[^"\\]|\\.)*)";\s*$/)
    if (m) out.set(m[1], m[2])
    else expect(line.trim() === '' || line.trim().startsWith('/*'), `unexpected line: ${line}`).toBe(true)
  }
  return out
}

const base = usageDescriptions(infoPlist)

describe('iOS permission texts', () => {
  it('asks for location, camera and photos', () => {
    expect([...base.keys()].sort()).toEqual([
      'NSCameraUsageDescription',
      'NSLocationWhenInUseUsageDescription',
      'NSPhotoLibraryUsageDescription',
    ])
  })

  it('lists every app language as a localization', () => {
    const block = infoPlist.match(/<key>CFBundleLocalizations<\/key>\s*<array>([\s\S]*?)<\/array>/)
    const listed = [...(block?.[1] ?? '').matchAll(/<string>(\w+)<\/string>/g)].map((m) => m[1])
    expect(listed.sort()).toEqual([...LOCALES].sort())
  })

  it.each(LOCALES)('has every text in %s', (locale) => {
    const file = new URL(`${locale}.lproj/InfoPlist.strings`, iosApp)
    expect(existsSync(file)).toBe(true)
    const texts = parseStrings(readFileSync(file, 'utf8'))
    expect([...texts.keys()].sort()).toEqual([...base.keys()].sort())
    for (const [key, text] of texts) expect(text.trim().length, key).toBeGreaterThan(10)
  })

  it('builds every translation and the privacy manifest into the app', () => {
    const project = readFileSync(new URL('../App.xcodeproj/project.pbxproj', iosApp), 'utf8')
    for (const locale of LOCALES) expect(project).toContain(`path = ${locale}.lproj/InfoPlist.strings;`)
    expect(project).toContain('/* InfoPlist.strings in Resources */,')
    expect(project).toContain('/* PrivacyInfo.xcprivacy in Resources */,')
    const regions = project.match(/knownRegions = \(([^)]*)\)/)?.[1] ?? ''
    for (const locale of LOCALES) expect(regions).toMatch(new RegExp(`\\b${locale},`))
  })

  it('falls back to the English texts', () => {
    const en = parseStrings(readFileSync(new URL('en.lproj/InfoPlist.strings', iosApp), 'utf8'))
    expect(en).toEqual(base)
  })
})

// Notifications about the journey (useNotifications.ts): Firebase Cloud Messaging with Firebase Installation IDs.
describe('push notifications', () => {
  const androidMain = new URL('../app/android/app/src/main/', import.meta.url)
  const manifest = readFileSync(new URL('AndroidManifest.xml', androidMain), 'utf8')

  it('lets iOS deliver pushes to the app', () => {
    expect(infoPlist).toMatch(/<key>UIBackgroundModes<\/key>\s*<array>\s*<string>remote-notification<\/string>/)
    expect(infoPlist).toMatch(/<key>FirebaseMessagingInstallationIdEnabled<\/key>\s*<true\/>/)
    const entitlements = readFileSync(new URL('App.entitlements', iosApp), 'utf8')
    expect(entitlements).toMatch(/<key>aps-environment<\/key>\s*<string>development<\/string>/)
    const project = readFileSync(new URL('../App.xcodeproj/project.pbxproj', iosApp), 'utf8')
    expect(project.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g)).toHaveLength(2)
    const delegate = readFileSync(new URL('AppDelegate.swift', iosApp), 'utf8')
    expect(delegate).toContain('.capacitorDidRegisterForRemoteNotifications')
    expect(delegate).toContain('FirebaseMessagingPlugin.handleRemoteNotificationReceived')
  })

  it('asks for the permission on Android and shows a small icon of its own', () => {
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS')
    expect(manifest).toMatch(/firebase_messaging_installation_id_enabled"\s*android:value="true"/)
    expect(manifest).toMatch(/default_notification_icon"\s*android:resource="@drawable\/ic_stat_notify"/)
    expect(existsSync(new URL('res/drawable/ic_stat_notify.xml', androidMain))).toBe(true)
  })
})

// The journey live in a notification that stays (shared/live.ts): Android draws it itself
// (LiveNotification.java), iOS as a Live Activity (widget extension LiveJourney).
describe('live notification', () => {
  const androidMain = new URL('../app/android/app/src/main/', import.meta.url)
  const javaDir = new URL('java/com/traummedia/livetransit/', androidMain)
  const manifest = readFileSync(new URL('AndroidManifest.xml', androidMain), 'utf8')
  const java = (name: string) => readFileSync(new URL(name, javaDir), 'utf8')
  const extension = new URL('../app/ios/App/LiveJourney/', import.meta.url)
  const widget = readFileSync(new URL('JourneyLiveActivity.swift', extension), 'utf8')
  const attributes = readFileSync(new URL('JourneyAttributes.swift', iosApp), 'utf8')
  const project = readFileSync(new URL('../App.xcodeproj/project.pbxproj', iosApp), 'utf8')

  const expected = Object.entries(MODE_STYLE)
    .map(([mode, s]) => [mode, s.color.toLowerCase()])
    .sort()

  it('draws each kind of vehicle in the color of the app', () => {
    const javaColors = [...java('LiveNotification.java').matchAll(/MODE_COLORS\.put\("(\w+)", Color\.parseColor\("(#[0-9a-fA-F]{6})"\)\)/g)].map((m) => [m[1], m[2].toLowerCase()])
    expect(javaColors.sort()).toEqual(expected)
    const swiftColors = [...widget.matchAll(/"(\w+)": 0x([0-9a-fA-F]{6})/g)].map((m) => [m[1], `#${m[2].toLowerCase()}`])
    expect(swiftColors.sort()).toEqual(expected)
  })

  it('opens the journey when tapped', () => {
    expect(java('LiveNotification.java')).toContain(`OPEN_URL = "${LIVE_URL}"`)
    expect(widget).toContain(`URL(string: "${LIVE_URL}")`)
    const scheme = LIVE_URL.split(':')[0]
    expect(infoPlist).toMatch(new RegExp(`<key>CFBundleURLSchemes</key>\\s*<array>\\s*<string>${scheme}</string>`))
  })

  it('draws the server’s data messages on Android, the plugin’s service handing on the rest', () => {
    expect(manifest).toMatch(/android:name="io\.capawesome\.capacitorjs\.plugins\.firebase\.messaging\.MessagingService"\s*tools:node="remove"/)
    expect(manifest).toMatch(/android:name="\.JourneyMessagingService"[\s\S]*?com\.google\.firebase\.MESSAGING_EVENT/)
    expect(manifest).toMatch(/android:name="\.LiveReceiver"/)
    expect(manifest).toContain('android.permission.POST_PROMOTED_NOTIFICATIONS')
    expect(java('JourneyMessagingService.java')).toMatch(/data\.get\("live"\)[\s\S]*data\.get\("liveEnd"\)[\s\S]*super\.onMessageReceived/)
    expect(java('MainActivity.java')).toMatch(/registerPlugin\(LiveJourneyPlugin\.class\);\s*super\.onCreate/)
    expect(java('LiveJourneyPlugin.java')).toContain('@CapacitorPlugin(name = "LiveJourney")')
  })

  it('keeps the Live Activity’s state as the server sends it', () => {
    const fields = [...(attributes.match(/struct ContentState[^{]*\{([\s\S]*?)\n {4}\}/)?.[1] ?? '').matchAll(/var (\w+):/g)].map((m) => m[1])
    expect(fields.sort()).toEqual(Object.keys(activityState(sampleCard)).sort())
    expect(attributes).toContain(`struct ${ACTIVITY_TYPE}: ActivityAttributes`)
    expect(attributes).toMatch(/var key: String/)
  })

  it('builds the widget extension into the iOS app and allows Live Activities', () => {
    expect(infoPlist).toMatch(/<key>NSSupportsLiveActivities<\/key>\s*<true\/>/)
    expect(project).toContain('productType = "com.apple.product-type.app-extension";')
    expect(project).toContain('LiveJourney.appex in Embed Foundation Extensions')
    expect(project).toContain('PRODUCT_BUNDLE_IDENTIFIER = app.livetransit.LiveJourney;')
    for (const file of ['JourneyAttributes.swift', 'LiveJourneyPlugin.swift', 'LiveActivities.swift', 'LiveJourneyBundle.swift', 'JourneyLiveActivity.swift']) {
      expect(project, file).toContain(`/* ${file} in Sources */`)
    }
    // both targets compile the attributes
    expect(project.match(/\/\* JourneyAttributes\.swift in Sources \*\/,/g)).toHaveLength(2)
    expect(readFileSync(new URL('CapacitorView.swift', iosApp), 'utf8')).toContain('registerPluginInstance(LiveJourneyPlugin())')
    expect(readFileSync(new URL('AppDelegate.swift', iosApp), 'utf8')).toContain('LiveActivities.shared.observe()')
  })
})
