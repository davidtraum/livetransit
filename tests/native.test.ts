import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../app/src/i18n/detect'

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
