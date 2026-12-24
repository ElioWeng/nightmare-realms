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
  },
};

export default config;
