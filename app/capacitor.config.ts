import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.livetransit',
  appName: 'livetransit',
  webDir: 'dist',
  backgroundColor: '#ffffff',
  plugins: {
    StatusBar: { overlaysWebView: true, style: 'LIGHT' },
    // sign-in with Google in the profile tab; the other providers' SDKs stay out of the apps
    SocialLogin: {
      providers: { google: true, facebook: false, apple: false, twitter: false },
      logLevel: 1,
    },
  },
}

export default config
