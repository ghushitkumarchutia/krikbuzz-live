import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { registration } from "../support.ts";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function select(page: Page, name: string) {
  const nav = page.getByRole("navigation", { name: "Match sections" });
  if (await nav.isVisible())
    await nav.getByRole("button", { name, exact: true }).click();
}
async function live(page: Page) {
  await expect(
    page.getByRole("region", { name: "Live scoreboard" }),
  ).toContainText("● Live", { timeout: 12000 });
}
async function enter(
  page: Page,
  account: { name: string; email: string; password: string },
  signup: boolean,
) {
  const action = signup ? "Create account" : "Sign in";
  await button(page, action).click();
  const dialog = page.getByRole("dialog");
  if (signup) await dialog.getByLabel("Display name").fill(account.name);
  await dialog.getByLabel("Email address").fill(account.email);
  await dialog.getByLabel("Password", { exact: true }).fill(account.password);
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await expect(dialog).toContainText("Signed in as a fan.");
  await page.keyboard.press("Escape");
}

test("U1 all mobile sections, names, keyboard traversal, reduced motion and reflow", async ({
  page,
  browserName,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await live(page);
  const status = page
    .getByRole("region", { name: "Live scoreboard" })
    .locator('[aria-live="polite"]');
  await expect(status).toHaveAttribute("aria-atomic", "true");
  await expect(status).toContainText(/for .* after .* overs/);
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    for (const name of ["Feed", "Predict", "Rankings", "Chat", "Ask"]) {
      const item = page
        .getByRole("navigation", { name: "Match sections" })
        .getByRole("button", { name, exact: true });
      if (width < 1024) {
        await item.focus();
        await page.keyboard.press("Enter");
        await expect(item).toHaveAttribute("aria-pressed", "true");
        await expect(item).toBeFocused();
        const box = await item.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.width).toBeGreaterThanOrEqual(44);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
    await expect(page.getByLabel("Your question")).toBeVisible();
  }
  const jump = page
    .getByRole("navigation", { name: "Jump to match section" })
    .getByRole("link", { name: "Ask" });
  await jump.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#match-ask")).toBeInViewport();
  await page.setViewportSize({ width: 640, height: 440 });
  await page.locator("html").evaluate((node) => (node.style.zoom = "200%"));
  await expect(page.getByLabel("Your question")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(640);
  await button(page, "Who is the top scorer?").click();
  await expect(page.getByLabel("Your question")).toBeFocused();
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  await expect(button(page, "Ask the match")).toBeFocused();
  await page.getByLabel("Your question").fill("Who will win the match?");
  await button(page, "Ask the match").click();
  await expect(
    page.getByText("I can’t answer that from the stored match data."),
  ).toBeVisible();
});

test("U1 provider outage preserves drafts, suppresses stale chat and leaves the score live", async ({
  page,
  context,
}) => {
  test.skip(
    process.env.RUN_PAID_BROWSER === "yes",
    "Uses the provider-disabled profile",
  );
  const person = JSON.parse(readFileSync(".local/users.json", "utf8")).find(
    (u: { role: string }) => u.role === "fan",
  );
  await page.goto("/");
  await live(page);
  await select(page, "Chat");
  await expect(button(page, "Sign in to chat")).toBeVisible();
  await enter(page, person, false);
  const draft = page.getByLabel("Your message");
  await draft.fill("Another close over.");
  const send = button(page, "Send message");
  await context.setOffline(true);
  await expect(send).toBeDisabled();
  await context.setOffline(false);
  await live(page);
  const rejected = page.waitForResponse((r) => r.url().endsWith("/chat"));
  await send.click();
  expect((await rejected).status()).toBe(503);
  await expect(draft).toHaveValue("Another close over.");
  await expect(page.locator("#chat-status")).toContainText(/unavailable|busy/i);
  await select(page, "Ask");
  await button(page, "Who is the top scorer?").click();
  const failed = page.waitForResponse((r) => r.url().endsWith("/ask"));
  await button(page, "Ask the match").click();
  expect((await failed).status()).toBe(503);
  await expect(page.getByLabel("Your question")).toHaveValue(
    "Who is the top scorer?",
  );
  await expect(page.locator("#ask-status")).toContainText(/unavailable|busy/i);
  await select(page, "Chat");
  await expect(draft).toHaveValue("Another close over.");
  const old = await page.getByTestId("last-ball").getAttribute("data-seq");
  await expect(page.getByTestId("last-ball")).not.toHaveAttribute(
    "data-seq",
    old!,
    { timeout: 7000 },
  );
});

test("U1 two fans see a moderated message once over real WSS, a rejected draft and a grounded answer", async ({
  page,
  browser,
}, info) => {
  test.skip(
    info.project.name !== "chromium",
    "Two independent desktop contexts exercise this journey once",
  );
  const paid = process.env.RUN_PAID_BROWSER === "yes";
  const viewer = await browser.newPage({ ignoreHTTPSErrors: true });
  let shutdown: (() => Promise<void>) | undefined;
  try {
    if (!paid) {
      process.loadEnvFile(".env");
      const { localDatabase } = await import("../support.ts");
      const { launch } = await import("../hubs.ts");
      const db = localDatabase();
      const hub = await launch(db, "browser-test", async (task, _, data) => {
        if (task === "moderation")
          return "original" in data && String(data.original).includes("idiot")
            ? { decision: "block", category: "harassment" }
            : { decision: "allow", category: "safe" };
        return {
          intent: "score",
          scope: "current",
          playerId: null,
          over: null,
          wording: "{team} are {score}.",
        };
      });
      shutdown = async () => {
        await hub.close();
        await db.end();
      };
      await page.route(/\/api\/matches\/demo\/(chat|ask)$/, async (route) => {
        const req = route.request(),
          headers = req.headers();
        const result = await hub.app.inject({
          method: "POST",
          url: new URL(req.url()).pathname,
          headers: {
            authorization: headers.authorization,
            ...(headers["idempotency-key"]
              ? { "idempotency-key": headers["idempotency-key"] }
              : {}),
          },
          payload: req.postDataJSON(),
        });
        await route.fulfill({
          status: result.statusCode,
          contentType: "application/json",
          body: result.body,
        });
      });
    }
    await Promise.all([page.goto("/"), viewer.goto("https://localhost:8443/")]);
    await Promise.all([live(page), live(viewer)]);
    const account = registration();
    await enter(page, account, true);
    const second = JSON.parse(readFileSync(".local/users.json", "utf8")).filter(
      (u: { role: string }) => u.role === "fan",
    )[1];
    await enter(viewer, second, false);
    const text =
      "Browser check " + randomUUID().slice(0, 8) + " <b>Great play!</b>";
    const draft = page.getByLabel("Your message");
    await draft.fill(text);
    await button(page, "Send message").click();
    for (const client of [page, viewer]) {
      await expect(client.getByText(text, { exact: true })).toHaveCount(1, {
        timeout: 8000,
      });
      await expect(
        client.locator("ol[aria-label='Approved messages'] b"),
      ).toHaveCount(0);
    }
    await draft.fill("You are an idiot");
    await button(page, "Send message").click();
    await expect(page.locator("#chat-status")).toContainText("respectful");
    await expect(draft).toHaveValue("You are an idiot");
    await viewer.reload();
    await live(viewer);
    await expect(viewer.getByText(text, { exact: true })).toHaveCount(1);
    await expect(
      viewer.getByText("You are an idiot", { exact: true }),
    ).toHaveCount(0);
    await page.getByLabel("Your question").fill("What is the score?");
    await button(page, "Ask the match").click();
    await expect(page.locator("#ask-status")).toContainText(
      /through ball #\d+.*(RIV|HIL).*\d+ for \d+/,
      { timeout: 9000 },
    );
  } finally {
    await viewer.close();
    await shutdown?.();
  }
});

test("U1 a slow initial snapshot keeps the introduction and account controls available", async ({
  page,
}) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/demo/state", async (route) => {
    await pending;
    await route.continue();
  });
  await page.goto("/");
  try {
    await expect(page.getByText("Loading demo match…")).toBeVisible();
    await button(page, "Sign in").click();
    await expect(
      page.getByRole("heading", { name: "Welcome back" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("link", { name: "How it works" }),
    ).toBeVisible();
  } finally {
    release();
  }
  await live(page);
});
