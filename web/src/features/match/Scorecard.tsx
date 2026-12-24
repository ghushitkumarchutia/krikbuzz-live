import { Summary } from "./Summary.tsx";
import type { Card, Snapshot } from "../../../../shared/contract.ts";
import type { Ball } from "../../../../shared/events.ts";
import type { Status } from "../../realtime/socket.ts";

export function label(ball: Ball) {
  if (ball.wicket) return "W";
  if (ball.kind === "wide") return "Wd";
  if (ball.kind === "no-ball") return "Nb";
  return String(ball.runs);
}
export function tone(ball: Ball) {
  if (ball.wicket) return "bg-rose-600 text-white";
  if (ball.runs >= 4) return "bg-lime text-pine";
  if (!ball.legal) return "bg-amber-100 text-amber-950";
  return "bg-white/15 text-white";
}

function context(card: Card) {
  if (card.result === "tie") return "Scores level · Match tied";
  if (card.result === "chase-won") return card.battingTeam + " won the chase";
  if (card.result === "defended") return "Target defended";
  if (card.score.status === "closed")
    return "Innings complete · Target " + (card.score.runs + 1);
  if (card.target !== null)
    return (
      "Target " +
      card.target +
      " · Need " +
      (card.target - card.score.runs) +
      " off " +
      (30 - card.score.legalBalls)
    );
  return "First innings · 5 overs";
}

export function Scorecard({
  data,
  status,
}: {
  data: Snapshot;
  status: Status;
}) {
  const last = data.balls.at(-1);
  const current =
    last?.score.status === "closed" && data.previous?.innings === last.innings
      ? data.previous
      : data.current;
  const score = current.score;
  const live = status === "Live";
  const over = data.balls
    .filter((b) => b.innings === last?.innings && b.over === last?.over)
    .slice(-8);
  return (
    <section
      aria-label='Live scoreboard'
      className='[@media(min-height:34rem)]:sticky top-0 z-10 bg-pine text-white shadow-sm'
    >
      <div className='relative mx-auto max-w-7xl px-4 py-3 sm:px-9 sm:py-5 lg:px-14'>
        <div className='flex flex-wrap items-center justify-between gap-1 text-xs font-semibold tracking-wide sm:text-sm'>
          <span>
            {data.teams.join(" v ")}{" "}
            <span className='ml-1 text-white/75'>
              · Demo · Round {Math.ceil(current.innings / 2)}
            </span>
          </span>
          <span className={live ? "text-lime" : "text-amber-200"}>
            <span aria-hidden='true'>● </span>
            {status}
          </span>
        </div>
        <div className='mt-2 flex flex-wrap items-end gap-x-5 gap-y-2 sm:gap-x-10'>
          <div className='flex items-baseline gap-2 font-bold tracking-tight'>
            <span className='text-lg text-lime sm:text-3xl'>
              {current.battingTeam}
            </span>
            <span
              data-testid='score'
              className='text-4xl tracking-tighter tabular-nums sm:text-6xl'
            >
              {score.runs}/{score.wickets}
            </span>
          </div>
          <div className='flex gap-4 pb-0.5 text-lg font-bold tabular-nums sm:gap-7 sm:text-2xl'>
            <div>
              <span className='block text-xs font-normal text-white/80'>
                Overs
              </span>
              {score.overs}
            </div>
            <div>
              <span className='block text-xs font-normal text-white/80'>
                Run rate
              </span>
              {score.runRate?.toFixed(2) ?? "—"}
            </div>
          </div>
          <div className='hidden sm:ml-auto sm:block'>
            <div className='mb-2 text-right text-xs text-white/75'>
              Over {last?.over ?? 1}
            </div>
            <div className='flex gap-1.5'>
              {over.map((b) => (
                <span
                  key={b.seq}
                  className={
                    "grid size-8 place-items-center rounded-full text-sm font-bold " +
                    tone(b)
                  }
                >
                  {label(b)}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className='mt-2 flex flex-wrap items-center justify-between gap-1 text-xs font-medium sm:text-sm'>
          <span>{context(current)}</span>
          <span
            className='text-white/80'
            data-testid='last-ball'
            data-seq={last?.seq ?? 0}
          >
            {last
              ? "#" +
                last.seq +
                " · " +
                (last.wicket
                  ? "Bowled"
                  : !last.legal
                    ? last.kind + " +1"
                    : last.runs + " run" + (last.runs === 1 ? "" : "s"))
              : "Waiting for the first ball"}
          </span>
        </div>
        {!live && (
          <p className='mt-1 text-xs text-amber-100'>
            Last confirmed{" "}
            {new Date(
              last?.generatedAtMs ?? data.serverTimeMs,
            ).toLocaleTimeString()}
          </p>
        )}
        <span className='sr-only' aria-live='polite' aria-atomic='true'>
          {live
            ? current.battingTeam +
              " " +
              score.runs +
              " for " +
              score.wickets +
              " after " +
              score.overs +
              " overs"
            : status}
        </span>
      </div>
    </section>
  );
}

export function InningsCard({ card }: { card: Card }) {
  return (
    <div>
      <details className='rounded-xl border border-ink/10 bg-white px-4'>
        <summary className='cursor-pointer py-3 text-sm font-bold'>
          {card.battingTeam} · Innings {card.innings % 2 === 1 ? 1 : 2} ·{" "}
          {card.score.runs}/{card.score.wickets} ({card.score.overs})
          <span className='mt-1 block font-normal text-grass'>
            {context(card)}
          </span>
        </summary>
        <table className='w-full text-left text-sm'>
          <thead>
            <tr>
              <th>Batter</th>
              <th className='text-right'>Runs</th>
            </tr>
          </thead>
          <tbody>
            {card.players.map((p) => (
              <tr className='border-b border-ink/10' key={p.id}>
                <td className='py-1.5'>
                  {p.name}{" "}
                  {p.out && <span className='text-rose-700'>· out</span>}
                </td>
                <td className='text-right'>{p.runs}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className='py-3 text-sm'>Extras · {card.extras}</p>
      </details>
      {card.score.status === "closed" && <Summary card={card} />}
    </div>
  );
}
