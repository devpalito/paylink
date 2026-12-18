import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.paycom.app',
  appName: 'PAYCOM',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    allowNavigation: ['*.bybit.com', '*.bitget.com', '*.binance.com', '*.alchemypay.org', 'paycom-5xe.pages.dev', 'paycom-api.assetpulse.workers.dev']
  },
  plugins: {
    Camera: {
      permissions: ['camera', 'photos']
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert']
    }
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false
  }
};
export default config;
