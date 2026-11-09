import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["github"]] : "list",
  expect: { timeout: 15_000 },
  timeout: 120_000,
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "owner-chromium",
      testIgnore: /cloud-portal\.spec\.ts/u,
      use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3000" },
    },
    {
      name: "cloud-member-chromium",
      testMatch: /cloud-portal\.spec\.ts/u,
      use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3100" },
    },
  ],
  webServer: [
    {
      command:
        "pnpm --filter @agng/web build && pnpm --filter @agng/web start --hostname 127.0.0.1",
      url: "http://127.0.0.1:3000/api/health",
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
      env: {
        APP_BASE_URL: "http://127.0.0.1:3000",
        AUTH_SECRET: "mock-test-auth-secret-that-is-long-enough-for-local-e2e",
        DATABASE_URL: "postgresql://agng:agng@127.0.0.1:5432/agng_phase73_test_isolated",
        REDIS_URL: "redis://127.0.0.1:6379/15",
        TOKEN_ENCRYPTION_KEY: "",
        OPENAI_API_KEY: "",
        DROPBOX_APP_KEY: "",
        DROPBOX_APP_SECRET: "",
        DROPBOX_REDIRECT_URI: "",
        NORMALIZED_STORAGE_DIR: "/private/tmp/agng-phase73-test-normalized",
        MOCK_EXTERNAL_SERVICES: "true",
        CLOUD_BRIDGE_ENABLED: "false",
        NODE_ENV: "test",
        LOG_LEVEL: "warn",
      },
    },
    {
      command: "pnpm --filter @agng/cloud-web dev --hostname 127.0.0.1 --port 3100",
      url: "http://127.0.0.1:3100/status",
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
      env: {
        NEXT_PUBLIC_CLOUD_PORTAL_MODE: "deterministic_mock",
        NEXT_PUBLIC_CLOUD_PROTOCOL_ID: "1.0.0",
        PORTAL_RUNTIME_MODE: "development",
        NODE_ENV: "development",
      },
    },
  ],
});
