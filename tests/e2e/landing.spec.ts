import { expect, test } from "@playwright/test";

test("public landing renders the compiled styles and links alongside the live match", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) requests.push(path);
  });
  page.on("websocket", (socket) =>
    requests.push(new URL(socket.url()).pathname),
  );

  await page.goto("/");
  await expect(page.getByRole("status", { name: "API status" })).toHaveText(
    "Connected",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.locator("#intro")).toHaveCSS(
    "background-color",
    "rgb(7, 54, 47)",
  );
  await expect
    .poll(() =>
      page
        .locator("#intro img")
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);

  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const action = page.getByRole("button", { name: "Create account" });
    await expect(action).toBeVisible();
    await expect(page.getByTestId("score")).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.getByRole("link", { name: "How it works" }).click();
  await expect(page).toHaveURL(/#how-it-works$/);
  await expect(
    page
      .locator("#how-it-works")
      .getByRole("heading", { name: "Predict the over" }),
  ).toBeInViewport();
  await page.getByRole("link", { name: "Krikbuzz Live introduction" }).click();
  await expect(page).toHaveURL(/#intro$/);
  await expect(
    page.getByRole("region", { name: "Live scoreboard" }),
  ).toContainText("● Live", { timeout: 12000 });
  await expect
    .poll(() => requests)
    .toEqual(
      expect.arrayContaining([
        "/api/health",
        "/api/matches",
        "/api/matches/demo/state",
        "/ws",
      ]),
    );
});

test("a failed health check keeps the introduction usable and retries the real API", async ({
  page,
}) => {
  await page.route("**/api/health", (route) => route.abort("failed"));
  await page.goto("/");
  await expect(page.getByRole("status", { name: "API status" })).toHaveText(
    "Unavailable",
  );
  await expect(page.getByRole("link", { name: "How it works" })).toBeVisible();
  await page.unroute("**/api/health");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("status", { name: "API status" })).toHaveText(
    "Connected",
  );
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("keyboard users can enter and dismiss the existing account form", async ({
  page,
}) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Create account" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog");
  await expect(
    panel.getByRole("heading", { name: "Create account" }),
  ).toBeFocused();
  await panel
    .getByRole("button", { name: "Sign in", exact: true })
    .press("Enter");
  await expect(
    panel.getByRole("heading", { name: "Welcome back" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
