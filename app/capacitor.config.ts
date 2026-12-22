import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.livetransit',
  appName: 'Bahnpilot',
  webDir: 'dist',
  plugins: {
    // status and gesture bar icons start as the system's light or dark mode has them, then App.vue sets them for
    // the app's own (useTheme.ts); index.html has viewport-fit=cover, saying so here saves a layout jump on Android
    SystemBars: { style: 'DEFAULT', initialViewportFitValueHint: 'cover' },
    StatusBar: { overlaysWebView: true, style: 'DEFAULT' },
    // sign-in with Google in the profile tab; the other providers' SDKs stay out of the apps
    SocialLogin: {
      providers: { google: true, facebook: false, apple: false, twitter: false },
      logLevel: 1,
    },
    // notifications (useNotifications.ts): none while the app is in front on iOS either, it shows the journey itself
    FirebaseMessaging: { presentationOptions: [] },
  },
}

export default config
