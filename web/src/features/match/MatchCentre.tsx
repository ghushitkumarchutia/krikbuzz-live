import { useState } from "react";
import type { AuthResponse } from "../../../../shared/contract.ts";
import { Ask } from "../ask/Ask.tsx";
import { Chat } from "../chat/Chat.tsx";
import { Leaderboard } from "../predictions/Leaderboard.tsx";
import { Predict } from "../predictions/Predict.tsx";
import { AdminControls } from "./AdminControls.tsx";
import { BallFeed } from "./BallFeed.tsx";
import { Scorecard, InningsCard } from "./Scorecard.tsx";
import { useMatch } from "./useMatch.ts";

const sections = ["Feed", "Predict", "Rankings", "Chat", "Ask"];

export function MatchCentre({
  session,
  login,
}: {
  session: AuthResponse | null;
  login: () => void;
}) {
  const fan = session?.user.role === "fan" ? session.token : undefined;
  const {
    data,
    status,
    issue,
    retry,
    refresh,
    picks,
    ranks,
    latest,
    rankError,
  } = useMatch(fan);
  const [panel, setPanel] = useState("Feed");
  const admin = session?.user.role === "admin";
  const live = status === "Live" && !issue;
  if (!data)
    return (
      <section className='grid min-h-64 place-items-center bg-pine p-6 text-white'>
        {issue ? (
          <div role='alert'>
            Match unavailable.{" "}
            <button
              className='min-h-11 cursor-pointer underline'
              onClick={retry}
            >
              Retry match
            </button>
          </div>
        ) : (
          <p className='motion-safe:animate-pulse'>Loading demo match…</p>
        )}
      </section>
    );
  return (
    <>
      <Scorecard data={data} status={status} />
      <div className='mx-auto max-w-7xl px-4 py-4 sm:px-9 lg:px-14 lg:py-6'>
        {(issue || status === "Inconsistent") && (
          <div role='alert'>
            Unable to verify the current score.{" "}
            <button onClick={retry} className='min-h-11 font-bold underline'>
              Reload match
            </button>
          </div>
        )}
        <nav
          aria-label='Jump to match section'
          className='mb-4 hidden items-center gap-2 lg:flex'
        >
          {sections.map((name) => (
            <a
              key={name}
              className='inline-flex min-h-11 items-center rounded-full border border-pine/20 bg-white px-5 text-sm font-bold text-grass hover:bg-lime focus-visible:outline-2 focus-visible:outline-grass'
              href={"#match-" + name.toLowerCase()}
            >
              {name}
            </a>
          ))}
        </nav>
        <nav
          className='mb-4 grid grid-cols-[1fr_1.2fr_1.4fr_1fr_1fr] rounded-xl bg-pine/10 p-1 lg:hidden'
          aria-label='Match sections'
        >
          {sections.map((name) => (
            <button
              key={name}
              aria-pressed={panel === name}
              aria-controls={"match-" + name.toLowerCase()}
              className={
                "min-h-11 cursor-pointer rounded-lg text-xs min-[375px]:text-sm font-bold focus-visible:outline-2 focus-visible:outline-grass " +
                (panel === name ? "bg-white text-pine shadow-sm" : "text-grass")
              }
              onClick={() => setPanel(name)}
            >
              {name}
            </button>
          ))}
        </nav>
        {rankError && (
          <p role='alert'>
            Could not refresh picks and rankings.{" "}
            <button className='min-h-11 underline' onClick={refresh}>
              Retry rankings
            </button>
          </p>
        )}
        <div className='grid gap-5 [&_[id^=match-]]:scroll-mt-48 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]'>
          <div
            id='match-feed'
            tabIndex={-1}
            className={panel === "Feed" ? "min-w-0" : "hidden min-w-0 lg:block"}
          >
            <div className='mb-3 grid gap-2 sm:grid-cols-2'>
              <InningsCard key={data.current.innings} card={data.current} />
              {data.previous && (
                <InningsCard key={data.previous.innings} card={data.previous} />
              )}
            </div>
            <BallFeed data={data} latest={latest} />
          </div>
          <div
            id='match-ask'
            tabIndex={-1}
            className={
              panel === "Ask"
                ? "min-w-0 lg:col-start-1 lg:row-start-2"
                : "hidden min-w-0 lg:col-start-1 lg:row-start-2 lg:block"
            }
          >
            <Ask
              key={session?.user.id}
              id={data.id}
              token={session?.token}
              live={live}
            />
          </div>
          <div className='min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1'>
            {admin && (
              <AdminControls
                token={session.token}
                seq={data.lastSeq}
                live={live}
              />
            )}
            <div
              id='match-predict'
              tabIndex={-1}
              className={panel === "Predict" ? "" : "hidden lg:block"}
            >
              <Predict
                key={session?.user.id}
                session={session}
                login={login}
                live={live && !rankError}
                target={data.predictionTarget}
                picks={picks}
                points={
                  ranks.find((r) => r.userId === session?.user.id)?.points ?? 0
                }
                refresh={refresh}
              />
            </div>
            <div
              id='match-chat'
              tabIndex={-1}
              className={panel === "Chat" ? "" : "hidden lg:block"}
            >
              <Chat
                key={session?.user.id}
                id={data.id}
                messages={data.chat}
                session={session}
                login={login}
                live={live}
                visible={panel === "Chat"}
              />
            </div>
            <div
              id='match-rankings'
              tabIndex={-1}
              className={panel === "Rankings" ? "" : "hidden lg:block"}
            >
              <Leaderboard rows={ranks} userId={session?.user.id} />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
