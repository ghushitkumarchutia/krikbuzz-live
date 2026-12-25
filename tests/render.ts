import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { target } from "../scripts/probe.ts";

const origin = target();
const browser = await chromium.launch();
try {
  const summaries = await Promise.all(
    [390, 1280].map(async (width) => {
      const page = await browser.newPage({
        ignoreHTTPSErrors: new URL(origin).hostname === "localhost",
        viewport: { width, height: 844 },
      });
      await page.addInitScript(() => {
        const receipts = new Map<number, number>();
        window.WebSocket = class extends WebSocket {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            this.addEventListener("message", (event) => {
              const at = performance.now();
              const frame = JSON.parse(event.data);
              if (frame.type === "ball") {
                performance.mark("ball-received", { detail: frame.seq });
                receipts.set(frame.seq, at);
              }
            });
          }
        };
        new MutationObserver((records) => {
          for (const { target } of records) {
            if (
              !(target instanceof HTMLElement) ||
              target.dataset.testid !== "last-ball"
            )
              continue;
            const seq = Number(target.dataset.seq);
            const start = receipts.get(seq);
            if (start === undefined) continue;
            receipts.delete(seq);
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                if (target.isConnected && Number(target.dataset.seq) === seq)
                  performance.measure("ball-render", { start, detail: seq });
              }),
            );
          }
        }).observe(document, {
          subtree: true,
          attributes: true,
          attributeFilter: ["data-seq"],
        });
      });
      await page.goto(origin);
      await page.waitForFunction(
        () => performance.getEntriesByName("ball-render").length >= 36,
        undefined,
        { timeout: 120000 },
      );
      const events = await page.evaluate(() =>
        performance.getEntriesByName("ball-render").map((entry) => ({
          seq: (entry as PerformanceMeasure).detail as number,
          duration: entry.duration,
        })),
      );
      const first = events[0]!.seq;
      const last = events.at(-1)!.seq;
      const received = await page.evaluate(() =>
        performance
          .getEntriesByName("ball-received")
          .map((entry) => (entry as PerformanceMark).detail as number),
      );
      const expected = Array.from(
        { length: last - first + 1 },
        (_, i) => first + i,
      );
      assert.deepEqual(
        received.filter((seq) => seq >= first && seq <= last),
        expected,
        `${width}px socket sequence`,
      );
      assert.deepEqual(
        events.map((event) => event.seq),
        expected,
        `${width}px rendered sequence`,
      );
      return {
        width,
        first,
        count: events.length,
        maxMs: Math.max(...events.map((event) => event.duration)),
      };
    }),
  );
  console.table(summaries);
  for (const row of summaries) assert.ok(row.maxMs < 1000);
} finally {
  await browser.close();
}
