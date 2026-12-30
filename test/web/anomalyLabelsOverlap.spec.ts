/**
 * Regression test for issue #28: on a phone-width screen, the "ANOMALY" labels drawn
 * above neighbouring flagged days in AnomalyTimeline.tsx sit on top of each other and
 * can't be read.
 *
 * The data below is the real output of `detectAnomalies` (src/core/anomaly.ts) run
 * against fixtures/anomaly-events.jsonl for the "growth" team with
 * `{ minBaselinePoints: 3, zScoreThreshold: 1.5 }` — the same fixture and detector the
 * issue points at, tuned (via the `zScoreThreshold` the real `/anomalies` endpoint
 * already accepts, see src/api/server.ts) so two calendar-adjacent days,
 * 2026-10-07 and 2026-10-08, both get flagged. (A third day, 2026-10-09, is also
 * flagged — the true spend spike the fixture is built around.)
 *
 * Like test/web/anomalyTimelineMobile.spec.ts (issue #25), this drives a real browser
 * via Playwright against the Vite dev server, so it isn't picked up by plain `npm test`
 * (vitest.config.ts only globs test/**\/*.test.ts). Run it explicitly:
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

// Real detectAnomalies() output for fixtures/anomaly-events.jsonl, team "growth",
// { minBaselinePoints: 3, zScoreThreshold: 1.5 }. The two days flagged with the lower
// z-scores (2026-10-07, 2026-10-08) are calendar-adjacent, exactly the case issue #28
// describes.
const ANOMALIES: Array<Record<string, unknown>> = [
  {
    team: "growth",
    bucketStart: "2026-10-02T00:00:00.000Z",
    spendUsd: 0.010151000000000002,
    baselineMeanUsd: 0.010430666666666666,
    baselineStdDevUsd: 0.00034437995812119384,
    zScore: -0.8120875215631572,
    isAnomalous: false,
  },
  {
    team: "growth",
    bucketStart: "2026-10-03T00:00:00.000Z",
    spendUsd: 0.007116000000000001,
    baselineMeanUsd: 0.01036075,
    baselineStdDevUsd: 0.0003218900239212136,
    zScore: -10.080306188035793,
    isAnomalous: false,
  },
  {
    team: "growth",
    bucketStart: "2026-10-04T00:00:00.000Z",
    spendUsd: 0.009163,
    baselineMeanUsd: 0.009711800000000001,
    baselineStdDevUsd: 0.0013294491189962854,
    zScore: -0.4128025602170755,
    isAnomalous: false,
  },
  {
    team: "growth",
    bucketStart: "2026-10-05T00:00:00.000Z",
    spendUsd: 0.006889,
    baselineMeanUsd: 0.009620333333333333,
    baselineStdDevUsd: 0.0012307287362462215,
    zScore: -2.219281351684388,
    isAnomalous: false,
  },
  {
    team: "growth",
    bucketStart: "2026-10-06T00:00:00.000Z",
    spendUsd: 0.008091,
    baselineMeanUsd: 0.009230142857142857,
    baselineStdDevUsd: 0.0014872121981912934,
    zScore: -0.7659585219434402,
    isAnomalous: false,
  },
  {
    team: "growth",
    bucketStart: "2026-10-07T00:00:00.000Z",
    spendUsd: 0.012322000000000001,
    baselineMeanUsd: 0.00908775,
    baselineStdDevUsd: 0.0014412686035226048,
    zScore: 2.244030010849588,
    isAnomalous: true,
  },
  {
    team: "growth",
    bucketStart: "2026-10-08T00:00:00.000Z",
    spendUsd: 0.012086000000000001,
    baselineMeanUsd: 0.009447111111111111,
    baselineStdDevUsd: 0.0016969302640319828,
    zScore: 1.5550956599823798,
    isAnomalous: true,
  },
  {
    team: "growth",
    bucketStart: "2026-10-09T00:00:00.000Z",
    spendUsd: 5.634870000000002,
    baselineMeanUsd: 0.009711000000000001,
    baselineStdDevUsd: 0.0017939763655076399,
    zScore: 3135.5814425170843,
    isAnomalous: true,
  },
];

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
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ apiKeyId: "key-test", team: "growth" }) }),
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

describe("AnomalyTimeline ANOMALY labels on a phone-width screen", () => {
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

  it("does not overlap labels of calendar-adjacent flagged days at a 375px viewport", async () => {
    const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
    try {
      await connectAndRenderChart(page, devServerUrl);

      const labels = await page.locator("text=ANOMALY").all();
      // Three days are flagged in this fixture (2026-10-07, 2026-10-08, 2026-10-09),
      // so there should be exactly three ANOMALY labels drawn.
      expect(labels).toHaveLength(3);

      const boxes = await Promise.all(labels.map((label) => label.boundingBox()));
      for (const box of boxes) expect(box).not.toBeNull();

      const sorted = boxes
        .filter((box): box is NonNullable<typeof box> => box !== null)
        .sort((a, b) => a.x - b.x);

      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1]!;
        const curr = sorted[i]!;
        // The label for a later (further right) flagged day must start at or after the
        // right edge of the previous label; otherwise the two overlap and are
        // unreadable, which is exactly what issue #28 reports for neighbouring days.
        expect(curr.x).toBeGreaterThanOrEqual(prev.x + prev.width);
      }
    } finally {
      await page.close();
    }
  }, 30_000);
});
