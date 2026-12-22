import { useEffect, useState } from "react";
import type { Delivery, Snapshot } from "../../../../shared/contract.ts";
import type { Update } from "../../../../shared/events.ts";
import { request } from "../../services/api.ts";
import { patchLine } from "./matchReducer.ts";
import { label, tone } from "./Scorecard.tsx";

type Props = {
  data: Snapshot;
  latest?: Extract<Update, { type: "commentary" }>;
};

export function BallFeed({ data, latest }: Props) {
  const [paused, setPaused] = useState<Delivery[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const shown = paused ?? data.balls;
  const oldest = shown[0]?.seq;
  useEffect(() => {
    if (latest)
      setPaused(
        (items) =>
          items &&
          patchLine(items, latest.payload.ballSeq, latest.payload.line),
      );
  }, [latest]);
  async function older() {
    setBusy(true);
    setError(false);
    try {
      const response = await request<{ balls: Delivery[] }>(
        "matches/" + data.id + "/history?before=" + oldest,
      );
      setPaused(response.balls);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label='Ball-by-ball feed'
      className='rounded-2xl border border-ink/10 bg-white px-4 sm:px-6'
    >
      <div className='flex items-center justify-between border-b border-ink/10 py-2'>
        <h2 className='text-lg font-bold tracking-tight'>Ball by ball</h2>
        <button
          disabled={busy}
          onClick={() => setPaused(paused ? undefined : data.balls)}
          className='min-h-11 cursor-pointer text-sm font-bold text-grass hover:underline'
        >
          {paused ? "Follow live" : "Pause feed"}
        </button>
      </div>
      {!shown.length && (
        <p className='py-8 text-sm'>Waiting for the first delivery.</p>
      )}
      <ol
        className='max-h-[32rem] overflow-y-auto overscroll-contain'
        tabIndex={0}
        aria-label='Deliveries, newest first'
      >
        {shown
          .slice()
          .reverse()
          .map((ball) => {
            const batter = data.roster.find(
              (p) => p.id === ball.batterId,
            )?.name;
            const bowler = data.roster.find(
              (p) => p.id === ball.bowlerId,
            )?.name;
            return (
              <li
                key={ball.seq}
                className='flex gap-3 border-b border-ink/10 py-4 last:border-0'
              >
                <div className='w-10 shrink-0 text-center'>
                  <span
                    className={
                      "mx-auto grid size-9 place-items-center rounded-full text-sm font-black " +
                      (ball.legal && !ball.wicket && ball.runs < 4
                        ? "bg-mist text-pine"
                        : tone(ball))
                    }
                  >
                    {label(ball)}
                  </span>
                  <span className='mt-1 block text-[0.7rem] text-ink/70'>
                    #{ball.seq}
                  </span>
                </div>
                <div className='min-w-0 flex-1'>
                  <div className='flex flex-wrap justify-between gap-1 text-xs font-medium text-grass'>
                    <span>
                      {ball.score.battingTeam} · Over {ball.over}, delivery{" "}
                      {ball.delivery}
                    </span>
                    <span>
                      {ball.score.runs}/{ball.score.wickets} ({ball.score.overs}
                      )
                    </span>
                  </div>
                  <p className='mt-1 text-sm font-semibold'>
                    {bowler} to {batter} ·{" "}
                    {ball.wicket
                      ? "Bowled"
                      : !ball.legal
                        ? ball.kind + " · 1 extra"
                        : ball.runs === 0
                          ? "Dot ball"
                          : ball.runs + " run" + (ball.runs === 1 ? "" : "s")}
                  </p>
                  <p className='mt-1 text-sm text-ink/70'>
                    {ball.commentary ??
                      (ball.commentaryStatus === "failed"
                        ? "Commentary unavailable"
                        : "Commentary pending")}
                  </p>
                </div>
              </li>
            );
          })}
      </ol>
      {error && <p role='alert'>History unavailable. Try again.</p>}
      {oldest !== undefined && oldest > 1 && (
        <button
          disabled={busy}
          className='min-h-12 w-full cursor-pointer border-t border-ink/10 text-sm font-bold text-grass'
          onClick={older}
        >
          {busy ? "Loading…" : "Earlier deliveries"}
        </button>
      )}
    </section>
  );
}
