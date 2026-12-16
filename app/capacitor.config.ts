import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.livetransit',
  appName: 'Bahnpilot',
  webDir: 'dist',
  backgroundColor: '#ffffff',
  plugins: {
    // the app is light only: dark status and gesture bar icons from the start, also in the system's dark mode;
    // index.html has viewport-fit=cover, saying so here saves a layout jump on Android
    SystemBars: { style: 'LIGHT', initialViewportFitValueHint: 'cover' },
    StatusBar: { overlaysWebView: true, style: 'LIGHT' },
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
