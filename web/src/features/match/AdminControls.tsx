import { useState } from "react";
import type { Ball } from "../../../../shared/events.ts";
import { request, RequestError } from "../../services/api.ts";

export function AdminControls({
  token,
  live,
  seq,
}: {
  token: string;
  live: boolean;
  seq: number;
}) {
  const [key, setKey] = useState<string>();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<number>();
  const [error, setError] = useState("");
  async function step() {
    const id = key ?? crypto.randomUUID();
    setKey(id);
    setPending(true);
    setError("");
    setResult(undefined);
    try {
      const { ball } = await request<{ ball: Ball }>("matches/demo/simulate", {
        method: "POST",
        headers: { authorization: "Bearer " + token, "Idempotency-Key": id },
      });
      setResult(ball.seq);
      setKey(undefined);
    } catch (e) {
      setError(
        e instanceof RequestError && e.status === 429
          ? "Limit reached. Wait before retrying."
          : "Check the feed before retrying this step.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <section className='rounded-2xl border border-grass/30 bg-white p-4'>
      <h2 className='font-bold'>Admin controls</h2>
      <button
        onClick={step}
        disabled={!live || pending}
        className='mt-2 min-h-11 cursor-pointer rounded-lg bg-pine px-4 text-sm font-bold text-white disabled:opacity-50'
      >
        {pending
          ? "Sending…"
          : key
            ? "Retry same step"
            : "Simulate one delivery"}
      </button>
      <p className='text-sm' aria-live='polite'>
        {error ||
          (result &&
            (seq >= result
              ? "Delivery #" + result + " confirmed in the feed"
              : "Waiting for delivery #" + result))}
      </p>
    </section>
  );
}
