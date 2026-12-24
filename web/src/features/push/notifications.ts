import { request } from "../../services/api.ts";
const path = "matches/demo/push-subscriptions";

export async function device() {
  if (
    !isSecureContext ||
    !("Notification" in window) ||
    !("PushManager" in window) ||
    !("serviceWorker" in navigator)
  )
    return;
  const { publicKey } = await request<{ publicKey: string | null }>(
    "push-config",
  );
  if (!publicKey) return;
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Service worker unavailable")), 6000),
    ),
  ]);
  const subscription = await registration.pushManager.getSubscription();
  return { registration, subscription, publicKey };
}

async function register(token: string, sub: PushSubscription) {
  const { endpoint, keys } = sub.toJSON();
  const result = await request<{ subscriptionId: string }>(path, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ endpoint, keys }),
  });
  return result.subscriptionId;
}
export type BrowserDevice = NonNullable<Awaited<ReturnType<typeof device>>>;
export async function enable(token: string, browser: BrowserDevice) {
  if ((await Notification.requestPermission()) !== "granted")
    throw new Error(
      "Notifications were not allowed. Change this site’s notification permission in browser settings.",
    );
  const subscription =
    browser.subscription ??
    (await browser.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: browser.publicKey,
    }));
  try {
    const id = await register(token, subscription);
    return { subscription, id };
  } catch (error) {
    if (!browser.subscription) await subscription.unsubscribe();
    throw error;
  }
}
export async function disable(
  token: string,
  subscription: PushSubscription,
  id?: string,
) {
  const subscriptionId = id ?? (await register(token, subscription));
  await request(path + "/" + subscriptionId, {
    method: "DELETE",
    headers: { authorization: "Bearer " + token },
  });
  await subscription.unsubscribe();
}
