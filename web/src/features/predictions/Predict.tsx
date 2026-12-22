import { useState } from "react";
import type { AuthResponse, Prediction } from "../../../../shared/contract.ts";
import type { Target } from "../../../../shared/events.ts";
import { buckets, type Bucket } from "../../../../shared/cricket.ts";
import { request, RequestError } from "../../services/api.ts";

type Props = {
  target: Target;
  session: AuthResponse | null;
  live: boolean;
  picks: Prediction[];
  points: number;
  login: () => void;
  refresh: () => void;
};

export function Predict({
  target,
  session,
  live,
  picks,
  points,
  login,
  refresh,
}: Props) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState<Prediction>();
  const [selection, setSelection] = useState<{ body: string; key: string }>();
  const matches = (pick: Target) =>
    pick.innings === target.innings && pick.over === target.over;
  const current =
    picks.find(matches) ??
    (accepted && matches(accepted) ? accepted : undefined);
  const previous = picks.find((p) => p.state !== "pending");
  const active = picks.find((p) => p.state === "pending" && !matches(p));
  async function send(bucket: Bucket) {
    if (!session || !live || sending || current) return;
    const body = JSON.stringify({
      innings: target.innings,
      over: target.over,
      bucket,
    });
    const key = selection?.body === body ? selection.key : crypto.randomUUID();
    setSelection({ body, key });
    setError("");
    setSending(true);
    try {
      const result = await request<{ prediction: Prediction }>(
        "matches/demo/predictions",
        {
          method: "POST",
          body,
          headers: {
            "Content-Type": "application/json",
            authorization: "Bearer " + session.token,
            "Idempotency-Key": key,
          },
        },
      );
      setAccepted(result.prediction);
    } catch (cause) {
      const code = cause instanceof RequestError ? cause.status : 0;
      setError(
        code === 409
          ? "That over is locked or already picked. Check the current target."
          : code === 429
            ? "Too many attempts. Wait before trying again."
            : code === 401
              ? "Session expired. Sign in again."
              : "Could not confirm your pick. Check your picks and retry.",
      );
    } finally {
      setSending(false);
      refresh();
    }
  }
  return (
    <section
      className='rounded-2xl border border-ink/10 bg-white p-5'
      aria-label='Predict the over'
    >
      <div className='flex items-baseline justify-between gap-2'>
        <h2 className='text-lg font-bold tracking-tight'>Predict the over</h2>
        {session?.user.role === "fan" && (
          <span className='text-sm font-bold text-grass'>{points} pts</span>
        )}
      </div>
      <p className='mt-2 text-xs font-semibold uppercase tracking-wide text-grass'>
        Round {Math.ceil(target.innings / 2)} · Innings{" "}
        {((target.innings - 1) % 2) + 1} · Over {target.over}
      </p>
      <p className='mt-2 text-sm'>How many runs, including extras?</p>
      <div className='mt-4 grid grid-cols-3 gap-2'>
        {buckets.map((bucket) => (
          <button
            key={bucket}
            disabled={
              session?.user.role === "admin" || !live || sending || !!current
            }
            onClick={() => (session ? send(bucket) : login())}
            className={
              "min-h-12 cursor-pointer rounded-xl border-2 text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default " +
              (current?.bucket === bucket
                ? "border-grass bg-grass text-white"
                : "border-pine/15 text-pine enabled:hover:border-grass enabled:hover:bg-lime disabled:opacity-60")
            }
          >
            {bucket}
          </button>
        ))}
      </div>
      <div className='mt-3 text-sm text-ink/80' aria-live='polite'>
        {!live
          ? "Waiting for live data."
          : !session
            ? "Sign in as a fan to predict."
            : session.user.role === "admin"
              ? "Only fans can make picks."
              : sending
                ? "Submitting…"
                : current
                  ? "Pick accepted · " + current.bucket
                  : "Choose once before the first delivery."}
      </div>
      {active && (
        <p className='mt-2 text-sm'>
          In play · Over {active.over} · {active.bucket}
        </p>
      )}
      {previous && (
        <p className='mt-2 text-sm font-bold text-grass'>
          Last pick · {previous.bucket} ·{" "}
          {previous.state === "void" ? "Void" : "+" + previous.points + " pts"}
        </p>
      )}
      {error && (
        <p role='alert' className='mt-2 text-sm text-rose-800'>
          {error}
        </p>
      )}
    </section>
  );
}
