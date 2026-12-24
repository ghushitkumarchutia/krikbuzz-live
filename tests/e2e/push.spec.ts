import { registration } from "../support.ts";
import { local as test } from "./local-browser.ts";
import { expect } from "@playwright/test";

test("B1 service worker filters stale events, tags duplicate wickets and focuses the match", async ({
  context,
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Playwright service worker inspection requires Chromium",
  );
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const worker = context.serviceWorkers()[0]!;
  const displayed = await worker.evaluate(async () => {
    const scope = self as unknown as {
      registration: ServiceWorkerRegistration;
      clients: { matchAll: () => Promise<unknown[]> };
    };
    const calls: { title: string; options: NotificationOptions }[] = [];
    scope.registration.showNotification = async (title, options = {}) => {
      calls.push({ title, options });
    };
    async function deliver(name: string, init: object) {
      const event = new Event(name);
      let work: Promise<void> | undefined;
      Object.assign(event, init, {
        waitUntil: (pending: Promise<void>) => {
          work = pending;
        },
      });
      self.dispatchEvent(event);
      await work;
    }
    for (const seq of [41, 42, 42, 43]) {
      const payload = {
        matchId: "demo",
        team: "RIV",
        seq,
        runs: 10,
        wickets: 1,
        expires: Date.now() + (seq === 41 ? -1 : 60000),
      };
      await deliver("push", { data: { json: () => payload } });
    }
    let focused = false,
      message = "";
    scope.clients.matchAll = async () => [
      {
        url: location.origin + "/",
        focus: async () => {
          focused = true;
        },
        postMessage: (m: string) => {
          message = m;
        },
      },
    ];
    await deliver("notificationclick", {
      notification: { close() {}, data: calls[0]?.options.data },
    });
    return {
      focused,
      message,
      calls: calls.map((c) => [c.title, c.options.tag]),
    };
  });
  expect(displayed).toEqual({
    focused: true,
    message: "show-demo",
    calls: [
      ["Wicket · RIV 10/1", "demo-42"],
      ["Wicket · RIV 10/1", "demo-42"],
      ["Wicket · RIV 10/1", "demo-43"],
    ],
  });
});

test("B1 fan permission is explicit, denial is recoverable and unsubscribe reaches the owner route", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium", "One browser permission adapter");
  let registers = 0,
    revocations = 0;
  await page.route("**/api/push-config", (route) =>
    route.fulfill({ json: { publicKey: "test-key" } }),
  );
  await page.route("**/api/matches/demo/push-subscriptions", (route) => {
    expect(route.request().method()).toBe("POST");
    expect(Boolean(route.request().headers().authorization)).toBe(true);
    registers++;
    return route.fulfill({ json: { subscriptionId: "test-id" } });
  });
  await page.route(
    "**/api/matches/demo/push-subscriptions/test-id",
    (route) => {
      expect(route.request().method()).toBe("DELETE");
      revocations++;
      return route.fulfill({ json: { subscriptionId: "test-id" } });
    },
  );
  await page.addInitScript(() => {
    let permission: NotificationPermission = "default";
    let prompts = 0;
    Object.defineProperty(Notification, "permission", {
      get: () => permission,
    });
    Notification.requestPermission = async () => {
      prompts++;
      document.body.dataset.prompts = String(prompts);
      permission = prompts === 1 ? "default" : "granted";
      return permission;
    };
    PushManager.prototype.getSubscription = async () => null;
    PushManager.prototype.subscribe = async (options) => {
      if (
        permission !== "granted" ||
        !options?.userVisibleOnly ||
        options.applicationServerKey !== "test-key"
      )
        throw new Error("Incorrect push request");
      return {
        toJSON: () => ({
          endpoint: "https://example.invalid/device",
          keys: { auth: "fixture", p256dh: "fixture" },
        }),
        unsubscribe: async () => {
          document.body.dataset.unsubscribed = "yes";
          return true;
        },
      } as unknown as PushSubscription;
    };
  });
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Live scoreboard" }),
  ).toContainText("● Live");
  const fan = registration();
  await page.getByRole("button", { name: "Create account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Display name").fill(fan.name);
  await dialog.getByLabel("Email address").fill(fan.email);
  await dialog.getByLabel("Password", { exact: true }).fill(fan.password);
  await dialog.getByRole("button", { name: "Create account" }).click();
  await expect(dialog).toContainText("Signed in as a fan.");
  await page.keyboard.press("Escape");
  const button = page.getByRole("button", { name: "Notify me of wickets" });
  await expect(button).toBeVisible();
  expect(await page.locator("body").getAttribute("data-prompts")).toBeNull();
  await button.click();
  await expect(page.getByText(/Notifications were not allowed/)).toBeVisible();
  expect(registers).toBe(0);
  await button.click();
  await page.getByRole("button", { name: "Turn off wicket alerts" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-unsubscribed",
    "yes",
  );
  expect([registers, revocations]).toEqual([1, 1]);
});
