import { local as test } from "./local-browser.ts";
import { chromium, expect } from "@playwright/test";

test("B2 offline cold page loads only public state and resumes the exact cursor", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Local certificate and offline emulation use Chromium",
  );
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Live scoreboard" }),
  ).toContainText("● Live");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  await context.setOffline(true);
  await expect(page.getByText("● Offline", { exact: true })).toBeVisible();
  const score = await page.getByTestId("score").textContent();
  const seq = Number(
    await page.getByTestId("last-ball").getAttribute("data-seq"),
  );
  const cache = await page.evaluate(async () => {
    const paths = (
      await Promise.all(
        (await caches.keys()).map(async (k) =>
          (await (await caches.open(k)).keys()).map(
            (req) => new URL(req.url).pathname,
          ),
        ),
      )
    ).flat();
    const card = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        const open = indexedDB.open("krikbuzz-public");
        open.onsuccess = () => {
          const req = open.result
            .transaction("cards")
            .objectStore("cards")
            .get("demo");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        };
      },
    );
    return { paths, keys: Object.keys(card), seq: card.lastSeq };
  });
  expect(cache.seq).toEqual(seq);
  expect(cache.keys).toEqual(
    expect.arrayContaining([
      "version",
      "current",
      "previous",
      "lastSeq",
      "serverTimeMs",
      "balls",
      "roster",
    ]),
  );
  for (const key of [
    "chat",
    "leaderboard",
    "token",
    "predictions",
    "session",
    "question",
    "audio",
    "subscription",
  ])
    expect(cache.keys).not.toContain(key);
  expect(cache.paths.some((p) => p.endsWith(".css"))).toBe(true);
  expect(cache.paths.some((p) => p.startsWith("/api"))).toBe(false);
  await page.close();
  const fresh = await context.newPage();
  const sockets: string[] = [];
  fresh.on("websocket", (ws) => sockets.push(ws.url()));
  await fresh.goto("/");
  await expect(fresh.getByText("● Offline", { exact: true })).toBeVisible();
  await expect(fresh.getByTestId("score")).toHaveText(score!);
  await expect(fresh.getByTestId("last-ball")).toHaveAttribute(
    "data-seq",
    String(seq),
  );
  await expect(fresh.getByText(/Last confirmed/)).toBeVisible();
  await fresh.waitForTimeout(5100);
  await context.setOffline(false);
  await expect(
    fresh.getByRole("region", { name: "Live scoreboard" }),
  ).toContainText("● Live", { timeout: 10000 });
  expect(new URL(sockets[0]!).searchParams.get("since")).toBe(String(seq));
  await expect
    .poll(async () =>
      Number(await fresh.getByTestId("last-ball").getAttribute("data-seq")),
    )
    .toBeGreaterThanOrEqual(seq + 2);
});

test("B2 a new browser process opens the saved shell and handles evicted data", async ({
  launchOptions,
  baseURL,
}, info) => {
  test.skip(info.project.name !== "chromium", "One persistent desktop profile");
  const profile = info.outputPath("offline-profile");
  const browser = await chromium.launchPersistentContext(profile, {
    ...launchOptions,
    baseURL,
  });
  let seq: string | null = null;
  try {
    const page = await browser.newPage();
    await page.goto("/");
    await expect(
      page.getByRole("region", { name: "Live scoreboard" }),
    ).toContainText("● Live");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await browser.setOffline(true);
    await expect(page.getByText("● Offline", { exact: true })).toBeVisible();
    seq = await page.getByTestId("last-ball").getAttribute("data-seq");
  } finally {
    await browser.close();
  }
  const cold = await chromium.launchPersistentContext(profile, {
    ...launchOptions,
    baseURL,
    offline: true,
  });
  try {
    const page = await cold.newPage();
    await page.goto("/");
    await expect(page.getByTestId("last-ball")).toHaveAttribute(
      "data-seq",
      seq!,
    );
    await expect(page.getByText("● Offline", { exact: true })).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const del = indexedDB.deleteDatabase("krikbuzz-public");
          del.onsuccess = () => resolve();
          del.onerror = () => reject(del.error);
        }),
    );
    await page.reload();
    await expect(page.getByText(/No saved scorecard/)).toBeVisible();
    await cold.setOffline(false);
    await expect(
      page.getByRole("region", { name: "Live scoreboard" }),
    ).toContainText("● Live", { timeout: 9000 });
  } finally {
    await cold.close();
  }
});
