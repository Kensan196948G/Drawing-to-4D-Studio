import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8791';
const viewport = { width: 1440, height: 900 };
// 既定（CI を含む）は Chromium のみ。E2E_BROWSERS=firefox,webkit で他ブラウザも有効にする（pnpm test:e2e:browsers）。
// ヘッドレスの Firefox は GPU の無い環境で WebGL を作れないため、test:e2e:browsers は Xvfb 上の画面ありモードで実行する
const extraBrowsers = new Set(
  (process.env.E2E_BROWSERS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean),
);
// 画面証拠（docs/evidence/screens）は Chromium だけで撮る
const notEvidence = ['**/screenshots.spec.ts'];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport } },
    ...(extraBrowsers.has('firefox')
      ? [{ name: 'firefox', testIgnore: notEvidence, use: { ...devices['Desktop Firefox'], viewport } }]
      : []),
    ...(extraBrowsers.has('webkit')
      ? [{ name: 'webkit', testIgnore: notEvidence, use: { ...devices['Desktop Safari'], viewport } }]
      : []),
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'pnpm exec tsx scripts/e2e-server.ts',
        url: `${baseURL}/healthz`,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
});
