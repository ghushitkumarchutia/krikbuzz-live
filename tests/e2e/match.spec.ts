import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { registration } from "../support.ts";

const seq = (page: Page) =>
  page.getByTestId("last-ball").getAttribute("data-seq").then(Number);
async function live(page: Page) {
  await expect(
    page.getByRole("region", { name: "Live scoreboard" }),
  ).toContainText("● Live", { timeout: 12000 });
}

test("U1 guest feed advances through account navigation, network loss and replay", async ({
  page,
  context,
}) => {
  const urls: string[] = [];
  page.on("websocket", (s) => urls.push(s.url()));
  await page.goto("/");
  await live(page);
  await expect(page.getByTestId("score")).toBeInViewport();
  const since = await seq(page);
  const sockets = urls.length;
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.poll(() => seq(page), { timeout: 6500 }).toBeGreaterThan(since);
  await page.keyboard.press("Escape");
  expect(urls.length).toBe(sockets);
  await page.getByRole("button", { name: "Pause feed" }).click();
  const item = page
    .getByRole("list", { name: "Deliveries, newest first" })
    .getByRole("listitem")
    .first();
  const text = await item.innerText();
  await context.setOffline(true);
  await expect(page.getByText("● Offline", { exact: true })).toBeVisible();
  const saved = await seq(page);
  await page.waitForTimeout(3400);
  await context.setOffline(false);
  await live(page);
  await expect.poll(() => seq(page)).toBeGreaterThan(saved);
  expect(Number(new URL(urls.at(-1)!).searchParams.get("since"))).toBe(saved);
  expect(await item.innerText()).toBe(text);
  await page.getByRole("button", { name: "Follow live" }).click();
  await expect(item).toContainText("#" + (await seq(page)));
});

test("U1 failed snapshot can retry without a reload", async ({ page }) => {
  await page.route("**/demo/state", (route) => route.abort());
  await page.goto("/");
  const retry = page.getByRole("button", { name: "Retry match" });
  await expect(retry).toBeVisible();
  await page.unroute("**/demo/state");
  await retry.click();
  await live(page);
});

test("A1 operator steps one delivery and sees a feed confirmation", async ({
  page,
}) => {
  const admin = JSON.parse(readFileSync(".local/users.json", "utf8")).find(
    (u: { role: string }) => u.role === "admin",
  );
  await page.goto("/");
  await live(page);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email address").fill(admin.email);
  await dialog.getByLabel("Password", { exact: true }).fill(admin.password);
  await dialog.getByRole("button", { name: "Sign in" }).click();
  await expect(dialog).toContainText("Signed in as an administrator.");
  await page.keyboard.press("Escape");
  const before = await seq(page);
  await page.getByRole("button", { name: "Simulate one delivery" }).click();
  await expect(page.getByText(/confirmed in the feed/)).toBeVisible();
  expect(await seq(page)).toBeGreaterThan(before);
});

test("P2 a second browser sees real settlement without refreshing", async ({
  page,
  browser,
}, info) => {
  test.skip(
    info.project.name !== "chromium",
    "Two desktop contexts exercise the full settlement interval",
  );
  test.setTimeout(135000);
  const viewer = await browser.newPage({ ignoreHTTPSErrors: true });
  const fan = registration();
  const name = "Fan " + fan.email.slice(0, 8);
  try {
    await page.goto("/");
    await viewer.goto(page.url());
    await Promise.all([live(page), live(viewer)]);
    await page.getByRole("button", { name: "Create account" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Display name").fill(name);
    await dialog.getByLabel("Email address").fill(fan.email);
    await dialog.getByLabel("Password", { exact: true }).fill(fan.password);
    await dialog.getByRole("button", { name: "Create account" }).click();
    await expect(dialog).toContainText("Signed in as a fan.");
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Simulate one delivery" }),
    ).toHaveCount(0);
    const row = viewer.getByRole("row").filter({ hasText: name });
    const pick = page.getByRole("button", { name: "6–10", exact: true });
    for (let n = 0; n < 4 && !(await row.count()); n++) {
      await expect(pick).toBeEnabled({ timeout: 20000 });
      const response = page.waitForResponse((r) =>
        r.url().endsWith("/predictions"),
      );
      await pick.click();
      const result = await response;
      if (result.status() === 409) {
        await page.waitForTimeout(1200);
        continue;
      }
      expect(result.ok()).toBeTruthy();
      await expect(
        page.getByText(/Pick accepted|In play/).first(),
      ).toBeVisible();
      await expect(pick).toBeEnabled({ timeout: 22000 });
    }
    await expect(row).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(/Last pick/)).toBeVisible();
    await expect(row).toContainText(/3|10/);
  } finally {
    await viewer.close();
  }
});
