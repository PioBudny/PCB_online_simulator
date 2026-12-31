import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  use: {
    baseURL: 'http://localhost:4173',
    // The tests start as a returning visitor with an empty board; the example of the first visit: e2e/start.spec.ts.
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'pcb-autosave', value: '{"pcb":{"parts":[],"wires":[]},"sch":{"parts":[],"wires":[]}}' }] }] },
  },
  webServer: { command: 'npm run build && npm run preview -- --port 4173', port: 4173, reuseExistingServer: true },
});
