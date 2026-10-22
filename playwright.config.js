import { defineConfig, devices } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WEB_PORT = "3142";
const API_PORT = "3143";
const MEET_DATA_DIR = join(tmpdir(), `yac-meet-e2e-${process.pid}`);

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: "retain-on-failure",
    // Fake camera + mic only (never the real devices). Loopback ICE because
    // both tabs share one machine: on this Mac, UDP between its LAN/VPN
    // interfaces is dropped intermittently (48 checks, 0 replies), which is
    // the host network, not the app.
    launchOptions: {
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--allow-loopback-in-peer-connection"],
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } }],
  webServer: [
    {
      command: "node server/index.js",
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: { MEET_DATA_DIR, API_PORT, MEET_TURN: "1", MEET_TURN_PORT: "3479", MEET_SFU_PORT: "3145" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "vite --config web/vite.config.js",
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { WEB_PORT, API_PORT },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
