import { test, expect } from "@playwright/test";

test("S1 two disposable fan logins work from clean browser contexts without admin access", async ({
  browser,
  baseURL,
}, info) => {
  test.skip(
    info.project.name !== "chromium",
    "Two independent evaluation sessions",
  );
  const identities = [
    ["river-stand@example.invalid", "Public demo River Stand"],
    ["hill-stand@example.invalid", "Public demo Hill Stand"],
  ] as const;
  const ids = new Set<string>();
  for (const [email, password] of identities) {
    const context = await browser.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
    });
    try {
      const page = await context.newPage();
      await page.goto("/");
      await expect(
        page.getByRole("region", { name: "Live scoreboard" }),
      ).toContainText("● Live", { timeout: 12000 });
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Email address").fill(email);
      await dialog.getByLabel("Password", { exact: true }).fill(password);
      const login = page.waitForResponse((r) =>
        r.url().endsWith("/api/auth/login"),
      );
      await dialog
        .getByRole("button", { name: "Sign in", exact: true })
        .click();
      await expect(dialog).toContainText("Signed in as a fan.");
      const { user, token } = await (await login).json();
      expect(user.role).toBe("fan");
      ids.add(user.id);
      const headers = { authorization: "Bearer " + token };
      const result = await context.request.post("/api/matches/demo/simulate", {
        headers,
      });
      expect(result.status()).toBe(403);
      await dialog.getByRole("button", { name: "Sign out" }).click();
      await expect(dialog.getByLabel("Email address")).toBeVisible();
      expect(
        (
          await context.request.get("/api/matches/demo/predictions/me", {
            headers,
          })
        ).status(),
      ).toBe(401);
    } finally {
      await context.close();
    }
  }
  expect(ids.size).toBe(2);
});
