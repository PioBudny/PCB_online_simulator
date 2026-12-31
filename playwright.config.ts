import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  use: {
    baseURL: 'http://localhost:4173',
    // The tests start as a returning visitor with an empty board; the example of the first visit: e2e/start.spec.ts.
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'breadboard-autosave', value: '{"parts":[],"wires":[]}' }] }] },
  },
  webServer: { command: 'npm run build && npm run preview -- --port 4173', port: 4173, reuseExistingServer: true },
});
