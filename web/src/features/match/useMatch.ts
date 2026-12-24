import { saveCard, loadCard } from "../../pwa/offline.ts";
import { useCallback, useEffect, useState } from "react";
import type {
  Match,
  Snapshot,
  Prediction,
  Ranking,
} from "../../../../shared/contract.ts";
import type { Update } from "../../../../shared/events.ts";
import { request } from "../../services/api.ts";
import { subscribe, type Status } from "../../realtime/socket.ts";
import { sequence } from "./matchReducer.ts";

export function useMatch(token?: string) {
  const [data, setData] = useState<Snapshot>();
  const [status, setStatus] = useState<Status>("Connecting");
  const [storageError, setStorageError] = useState(false);
  const [issue, setIssue] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [round, setRound] = useState(0);
  const [latest, setLatest] =
    useState<Extract<Update, { type: "commentary" }>>();
  const [ranks, setRanks] = useState<Ranking[]>();
  const [personal, setPersonal] = useState<{
    token: string;
    rows: Prediction[];
  }>();
  const [rankError, setRankError] = useState(false);
  const refresh = useCallback(() => setRound((n) => n + 1), []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!data) return;
    saveCard(data)
      .then(() => setStorageError(false))
      .catch(() => setStorageError(true));
  }, [data]);
  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    let stop: (() => void) | undefined;
    let frame: number | undefined;
    let timer: number | undefined;
    let rankDirty = false;
    let patch: typeof latest;
    setIssue(false);
    setStatus("Connecting");
    async function online() {
      const { matches } = await request<{ matches: Match[] }>("matches", {
        signal,
      });
      const demo = matches.find((m) => m.id === "demo");
      if (!demo) throw new Error("Demo missing");
      return request<Snapshot>("matches/demo/state", { signal });
    }
    async function start() {
      let cached = false;
      const initial = await online().catch(async () => {
        cached = true;
        return loadCard();
      });
      if (!initial) throw new Error("No saved scorecard");
      if (signal.aborted) return;
      setData(initial);
      setRanks(initial.leaderboard);
      const stream = sequence(initial, (_, event) => {
        if (event.type === "leaderboard") rankDirty = true;
        if (event.type === "commentary") patch = event;
        if (frame !== undefined) return;
        frame = requestAnimationFrame(() => {
          frame = undefined;
          setData(stream.current());
          if (rankDirty) {
            rankDirty = false;
            refresh();
          }
          if (patch) {
            setLatest(patch);
            patch = undefined;
          }
        });
      });
      stop = subscribe({
        ...stream,
        status: (next) => {
          setStatus(next);
          if (cached && next === "Live") {
            cached = false;
            refresh();
            void request<Snapshot>("matches/demo/state", { signal })
              .then((snapshot) => {
                if (signal.aborted) return;
                stream.restoreChat(snapshot);
                setData(stream.current());
              })
              .catch(() => {
                cached = true;
              });
          }
        },
      });
      timer = window.setInterval(async () => {
        const view = stream.current();
        if (
          !navigator.onLine ||
          document.hidden ||
          (!view.balls.some(
            (b) =>
              !b.commentary && view.serverTimeMs - b.generatedAtMs >= 30000,
          ) &&
            (!view.previous || view.previous.recap))
        )
          return;
        try {
          const snapshot = await request<Snapshot>("matches/demo/state", {
            signal,
          });
          if (signal.aborted) return;
          stream.syncCommentary(snapshot.balls, snapshot.previous);
          setData(stream.current());
        } catch {
          if (signal.aborted) return;
        }
      }, 30000);
    }
    start().catch(() => {
      if (!signal.aborted) {
        setIssue(true);
        setStatus(navigator.onLine ? "Stale" : "Offline");
      }
    });
    const reconnect = () => {
      if (!stop) retry();
    };
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("online", reconnect);
      abort.abort();
      stop?.();
      window.clearInterval(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [attempt, refresh, retry]);
  const id = data?.id;
  useEffect(() => {
    if (!id) return;
    if (!token) setPersonal(undefined);
    const ctl = new AbortController();
    const signal = ctl.signal;
    const path = "matches/" + encodeURIComponent(id);
    async function reconcile() {
      const [board, mine] = await Promise.all([
        request<{ leaderboard: Ranking[] }>(path + "/leaderboard", { signal }),
        token
          ? request<{ predictions: Prediction[] }>(path + "/predictions/me", {
              headers: { authorization: "Bearer " + token },
              signal,
            })
          : null,
      ]);
      if (signal.aborted) return;
      setRanks(board.leaderboard);
      setPersonal(
        mine && token ? { token, rows: mine.predictions } : undefined,
      );
      setRankError(false);
    }
    reconcile().catch(() => {
      if (!signal.aborted) setRankError(true);
    });
    return () => ctl.abort();
  }, [id, token, round, attempt]);
  const picks = token && personal?.token === token ? personal.rows : [];
  return {
    data,
    status,
    issue,
    storageError,
    retry,
    refresh,
    picks,
    ranks: ranks ?? [],
    rankError,
    latest,
  };
}
