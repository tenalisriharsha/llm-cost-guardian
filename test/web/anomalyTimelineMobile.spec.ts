/**
 * Regression test for issue #25: the "Spend anomalies" chart becomes unreadable on
 * phone-width screens because AnomalyTimeline.tsx draws a fixed 760x220 SVG viewBox
 * with width="100%" but a fixed pixel height. On a ~287px-wide mobile card, the
 * browser's default `preserveAspectRatio="xMidYMid meet"` scales the whole drawing
 * (including the 10.5px labels and ANOMALY marker text) down to well under half size,
 * and letterboxes the remaining height.
 *
 * This isn't exercised by plain `npm test` (vitest.config.ts only globs
 * `test/**\/*.test.ts`, and this file intentionally uses a `.spec.ts` suffix so it isn't
 * picked up there or by `web`'s own vitest config) because it drives a real browser
 * against the actual Vite dev server via Playwright — a devDependency of the root
 * package, not of web/, and CI has no browser installed for it. Run it explicitly:
 *
 *   npx vitest run --config test/web/vitest.e2e.config.ts
 *
 * Requires Chromium to be installed for the `playwright` package
 * (`npx playwright install chromium` if it isn't already).
 */
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "../../web");

const ANOMALOUS_DAY: Record<string, unknown> = {
  team: "test-team",
  bucketStart: "2026-12-20T00:00:00.000Z",
  spendUsd: 420.5,
  baselineMeanUsd: 40,
  baselineStdDevUsd: 5,
  zScore: 76.1,
  isAnomalous: true,
};

function normalDay(dayOffset: number): Record<string, unknown> {
  return {
    team: "test-team",
    bucketStart: `2026-12-${String(10 + dayOffset).padStart(2, "0")}T00:00:00.000Z`,
    spendUsd: 38 + dayOffset,
    baselineMeanUsd: 40,
    baselineStdDevUsd: 5,
    zScore: 0.4,
    isAnomalous: false,
  };
}

const ANOMALIES = [...Array.from({ length: 9 }, (_, i) => normalDay(i)), ANOMALOUS_DAY];

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, () => {
      const address = server.address();
      if (address && typeof address === "object") {
        const port = address.port;
        server.close(() => resolve(port));
      } else {
        server.close(() => reject(new Error("could not allocate a free port")));
      }
    });
  });
}

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Vite dev server at ${url} did not become ready in time: ${String(lastError)}`);
}

async function mockApi(page: Page): Promise<void> {
  await page.route("**/whoami", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ apiKeyId: "key-test", team: "test-team" }) }),
  );
  await page.route("**/budgets/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ statuses: [] }) }),
  );
  await page.route("**/report*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ by: "model", rows: [] }) }),
  );
  await page.route("**/anomalies", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ anomalies: ANOMALIES }) }),
  );
}

async function connectAndRenderChart(page: Page, devServerUrl: string): Promise<void> {
  await mockApi(page);
  await page.goto(devServerUrl);
  // Point the dashboard at itself: the real target URL doesn't matter since every
  // request is intercepted, and using the same origin as the dev server avoids CORS.
  await page.fill("#baseUrl", devServerUrl);
  await page.fill("#apiKey", "test-key");
  await page.click('button[type="submit"]');
  await page.waitForSelector('svg[aria-label="Daily spend with anomalous days highlighted"]');
}

describe("AnomalyTimeline on a phone-width screen", () => {
  let vite: ChildProcess;
  let devServerUrl: string;
  let browser: Browser;

  beforeAll(async () => {
    const port = await getFreePort();
    devServerUrl = `http://127.0.0.1:${port}`;
    vite = spawn("npx", ["vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], {
      cwd: WEB_DIR,
      stdio: "pipe",
    });
    await waitForServer(devServerUrl, 30_000);
    browser = await chromium.launch();
  }, 45_000);

  afterAll(async () => {
    await browser?.close();
    vite?.kill();
  });

  it("keeps the ANOMALY marker label legible at a 375px viewport", async () => {
    const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
    try {
      await connectAndRenderChart(page, devServerUrl);
      const label = page.locator("text=ANOMALY").first();
      await label.waitFor();
      const box = await label.boundingBox();
      expect(box).not.toBeNull();
      // The label is drawn at font-size 10.5 user units; rendered under 8px tall is
      // the "too small to read" failure the issue reports (currently ~4-5px at this
      // viewport because the fixed 760-wide viewBox is squeezed into a ~287px card).
      expect(box!.height).toBeGreaterThanOrEqual(8);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("keeps the chart readable on desktop widths (no regression)", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await connectAndRenderChart(page, devServerUrl);
      const label = page.locator("text=ANOMALY").first();
      await label.waitFor();
      const box = await label.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(8);
    } finally {
      await page.close();
    }
  }, 30_000);
});
