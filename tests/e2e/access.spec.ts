import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { registration } from "../support.ts";

test("direct HTTPS health, proxy boundary and both replicas", async ({
  request,
}) => {
  const instances = new Set<string>();
  for (let n = 0; n < 6; n++) {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    instances.add(res.headers()["x-request-id"]?.slice(0, 5) ?? "");
  }
  expect(instances).toEqual(new Set(["api-a", "api-b"]));
  expect((await request.get("/readyz")).status()).toBe(404);
  expect((await request.get("/api/other")).status()).toBe(404);
});

test("fan signup, sign out and login with a fresh in-memory session", async ({
  page,
}) => {
  const { name, email, password } = registration();
  await page.goto("/");
  await expect(page.getByText("Connected")).toBeVisible();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create account" })
    .click();
  await expect(page.getByText("Signed in as a fan.")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Signed in as a fan.")).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
  await page.reload();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
});

test("admin login, no public role selector and no narrow-screen overflow", async ({
  page,
}) => {
  const accounts = JSON.parse(readFileSync(".local/users.json", "utf8"));
  const admin = accounts.find(
    (user: { role: string }) => user.role === "admin",
  );
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('select, [name="role"]')).toHaveCount(0);
  await page.getByLabel("Email address").fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(page.getByText("Signed in as an administrator.")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
});
