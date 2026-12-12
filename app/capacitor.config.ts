import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.livetransit',
  appName: 'livetransit',
  webDir: 'dist',
  backgroundColor: '#ffffff',
  plugins: {
    StatusBar: { overlaysWebView: true, style: 'LIGHT' },
  },
}

export default config
