import { defineConfig } from "@playwright/test";
if (!process.env.FQ_E2E_CONTROL_DIR)
  throw Error("Use npm run test:e2e for an isolated acceptance workspace.");
const hosts = JSON.parse(process.env.FQ_TEST_HOSTS);
const baseURL = (host) => `http://127.0.0.1:${host.FQ_TEST_PORT}`;
// Tests that manipulate the fault controls use the primary fixture.
const controlled =
  /\/(workbench|message-delivery|research-run-results|agent-live-code-preview|agent-transcript-scroll)\.spec\.mjs$/;
const studio = /\/(inline-review|synthesis-studio)\.spec\.mjs$/;
const groups = [
  { name: "workbench", testMatch: controlled },
  { name: "studio", testMatch: studio },
  { name: "workspace", testIgnore: [controlled, studio] },
];
export default defineConfig({
  testDir: "./e2e",
  metadata: { revision: process.env.GITHUB_SHA || "local-working-tree" },
  fullyParallel: false,
  workers: hosts.length,
  projects: hosts.map((host, index) => ({
    ...(hosts.length === 1 ? {} : groups[index]),
    workers: 1,
    use: { baseURL: baseURL(host) },
  })),
  retries: 0,
  // Collect failures across independent workspace journeys in one CI run.
  maxFailures: 0,
  timeout: 120000,
  expect: { timeout: 30000 },
  reporter: [
    ["list"],
    ["json", { outputFile: "sdk-results/browser.json" }],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  outputDir: "test-results",
  use: {
    browserName: "chromium",
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: hosts.map((host, index) => ({
    command: "node scripts/agent-protocol-fixture.mjs",
    url: baseURL(host) + "/api/python/environment",
    timeout: 60000,
    reuseExistingServer: false,
    env: {
      ...host,
      // Keep the workspace and workbench servers on the unmodified SDK.
      ...(groups[index]?.name === "studio" && process.env.FQ_STUDIO_SDK
        ? { PYTHONPATH: process.env.FQ_STUDIO_SDK }
        : {}),
      FQ_TEST_REPAIR: "1",
      FQ_TEST_CONTROL: "1",
      FQ_TEST_RECOVERY: "1",
      FQ_COMPUTE_TRANSPORT: "local",
      FQ_LOCAL_PYTHON: process.env.FQ_LOCAL_PYTHON || "python3",
      FQ_EXPERIMENT_PYTHON: process.env.FQ_LOCAL_PYTHON || "python3",
    },
  })),
});
