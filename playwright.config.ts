/// <reference types="node" />

import { defineConfig, devices } from "@playwright/test";

const port = 5188;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  timeout: 30000,

  reporter: [
    ["list"],
    ["html", { open: "never" }],
  ],

  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    // Los flujos públicos no envían formularios y pueden arrancar sin credenciales reales.
    env: {
      VITE_USE_FIREBASE_EMULATORS: "true",
      VITE_FIREBASE_PROJECT_ID: "demo-contability-test",
      VITE_FIREBASE_API_KEY: "demo-siscount-e2e",
      VITE_FIREBASE_AUTH_DOMAIN: "demo-contability-test.firebaseapp.com",
      VITE_FIREBASE_STORAGE_BUCKET: "demo-contability-test.appspot.com",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "000000000000",
      VITE_FIREBASE_APP_ID: "demo-siscount-e2e",
    },
    timeout: 120000,
  },
});
