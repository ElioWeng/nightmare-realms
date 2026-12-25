import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.elioweng.nightmarerealms',
  appName: 'NightmareRealms',
  webDir: 'dist',
  backgroundColor: '#05060a',
  ios: {
    contentInset: 'never',
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    backgroundColor: '#05060a',
    // 虚拟安卓老 WebView 对 https://localhost scheme 白屏：改 http + cleartext
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
