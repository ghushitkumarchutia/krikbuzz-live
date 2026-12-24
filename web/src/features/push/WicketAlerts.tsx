import { useEffect, useState } from "react";
import {
  device,
  enable,
  disable,
  type BrowserDevice,
} from "./notifications.ts";

export function WicketAlerts({
  token,
  live,
}: {
  token: string;
  live: boolean;
}) {
  const [browser, setBrowser] = useState<BrowserDevice>();
  const [id, setId] = useState<string>();
  const [message, setMessage] = useState("Checking wicket alerts…");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    device()
      .catch(() => undefined)
      .then((value) => {
        if (cancelled) return;
        setBrowser(value);
        setMessage(
          !value
            ? "Wicket alerts unavailable. Use a supported browser or install on the Home Screen on iOS."
            : Notification.permission === "denied"
              ? "Notifications blocked. Allow them in site settings and reload."
              : value.subscription
                ? "This browser has a push subscription."
                : "",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [token, live]);
  async function toggle() {
    if (!browser || busy || !live) return;
    setBusy(true);
    try {
      if (browser.subscription) {
        await disable(token, browser.subscription, id);
        setBrowser({ ...browser, subscription: null });
        setId(undefined);
        setMessage("Wicket alerts turned off.");
      } else {
        const result = await enable(token, browser);
        setId(result.id);
        setBrowser({ ...browser, subscription: result.subscription });
        setMessage(
          "Wicket alerts on. To reset permission, open site settings.",
        );
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not change notifications. Check site permissions.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className='mb-3 rounded-xl border border-ink/10 bg-white px-4 py-2 text-sm'>
      {browser && (
        <button
          type='button'
          disabled={
            busy ||
            !live ||
            (!browser.subscription && Notification.permission === "denied")
          }
          className='min-h-11 cursor-pointer font-bold text-grass underline disabled:opacity-60'
          onClick={toggle}
        >
          {browser.subscription
            ? "Turn off wicket alerts"
            : "Notify me of wickets"}
        </button>
      )}
      <p role='status'>{message}</p>
    </div>
  );
}
