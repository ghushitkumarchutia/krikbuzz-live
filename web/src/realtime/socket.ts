import type { Ball, Update } from "../../../shared/events.ts";
import type { Match } from "../../../shared/contract.ts";
import { request } from "../services/api.ts";

export type Status =
  | "Connecting"
  | "Catching up"
  | "Live"
  | "Stale"
  | "Offline"
  | "Reconnecting"
  | "Inconsistent";
type Options = {
  current: () => Match;
  receive: (event: Ball | Update) => "ok" | "gap" | "reconnect";
  status: (value: Status) => void;
};

export function subscribe({ current, receive, status }: Options) {
  let socket: WebSocket | undefined;
  let retry = 0;
  let generation = 0;
  let timer: number | undefined;
  let stopped = false;
  let checked = false;
  let checking = false;
  let repairing = false;
  let expected = 0;
  let revision = 0;
  let last = Date.now();
  let controller = new AbortController();
  const path = "matches/" + encodeURIComponent(current().id);
  function clear() {
    generation++;
    controller.abort();
    controller = new AbortController();
    window.clearTimeout(timer);
    checked = false;
    checking = false;
    repairing = false;
    socket?.close();
    socket = undefined;
  }
  function reconnect() {
    if (stopped) return;
    clear();
    if (!navigator.onLine) {
      status("Offline");
      return;
    }
    status("Reconnecting");
    timer = window.setTimeout(
      connect,
      Math.min(
        8000,
        250 * 2 ** Math.min(5, retry++) * (1 + Math.random() * 0.4),
      ),
    );
  }
  function refresh() {
    if (
      !checked ||
      repairing ||
      current().lastSeq < expected ||
      current().lastRev < revision
    ) {
      status("Catching up");
      return;
    }
    if (Date.now() - last >= 4000) {
      status("Stale");
      return;
    }
    retry = 0;
    status("Live");
  }
  async function repair(gen: number) {
    if (repairing) return;
    repairing = true;
    status("Catching up");
    try {
      const { balls } = await request<{ balls: Ball[] }>(
        path + "/balls?since=" + current().lastSeq,
        { signal: controller.signal },
      );
      if (gen !== generation) return;
      let outcome = "ok";
      for (const ball of balls) {
        outcome = receive(ball);
        if (outcome === "reconnect") return reconnect();
      }
      repairing = false;
      if (outcome === "gap" || current().lastSeq < expected) return reconnect();
      if (balls.length) last = Date.now();
      refresh();
    } catch {
      if (gen === generation) reconnect();
    }
  }
  async function compare(gen: number) {
    if (checking || !socket || socket.readyState !== WebSocket.OPEN) return;
    checking = true;
    const { lastSeq, lastRev } = current();
    try {
      const { matches } = await request<{ matches: Match[] }>("matches", {
        signal: controller.signal,
      });
      if (gen !== generation) return;
      const h = matches.find((m) => m.id === current().id);
      if (!h || h.lastSeq < lastSeq || h.lastRev < lastRev) {
        clear();
        status("Inconsistent");
        return;
      }
      expected = h.lastSeq;
      revision = h.lastRev;
      checked = true;
      checking = false;
      if (current().lastSeq < expected && Date.now() - last >= 4000)
        await repair(gen);
      if (gen !== generation) return;
      if (current().lastRev < revision && Date.now() - last >= 4000)
        return reconnect();
      refresh();
    } catch {
      if (gen === generation) reconnect();
    }
  }
  async function connect() {
    if (stopped) return;
    clear();
    if (!navigator.onLine) {
      status("Offline");
      return;
    }
    const gen = generation;
    const { id, lastSeq, lastRev } = current();
    expected = lastSeq;
    revision = lastRev;
    status(retry ? "Reconnecting" : "Connecting");
    if (retry >= 2) {
      try {
        const head = await request<Match>(path + "/state", {
          signal: controller.signal,
        });
        if (gen !== generation) return;
        if (head.lastSeq < lastSeq || head.lastRev < lastRev) {
          status("Inconsistent");
          return;
        }
      } catch {
        if (gen === generation) reconnect();
        return;
      }
    }
    const url = new URL("/ws", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams({
      matchId: id,
      since: String(lastSeq),
      updatesSince: String(lastRev),
    }).toString();
    const ws = new WebSocket(url);
    socket = ws;
    timer = window.setTimeout(reconnect, 8000);
    ws.onopen = () => {
      if (gen !== generation) return;
      window.clearTimeout(timer);
      status("Catching up");
      void compare(gen);
    };
    ws.onmessage = (e) => {
      if (gen !== generation) return;
      try {
        const event = JSON.parse(e.data);
        if (
          !["ball", "leaderboard", "commentary", "chat", "summary"].includes(
            event.type,
          )
        )
          return reconnect();
        const outcome = receive(event);
        if (outcome === "reconnect") return reconnect();
        if (outcome === "gap") {
          void repair(gen);
          return;
        }
        if (event.type === "ball") last = Date.now();
        refresh();
      } catch {
        reconnect();
      }
    };
    ws.onclose = () => {
      if (gen === generation) reconnect();
    };
    ws.onerror = () => ws.close();
  }
  const visible = () => {
    if (!document.hidden) void compare(generation);
  };
  const offline = () => {
    clear();
    status("Offline");
  };
  window.addEventListener("online", connect);
  window.addEventListener("offline", offline);
  document.addEventListener("visibilitychange", visible);
  const watchdog = window.setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN && Date.now() - last >= 4000) {
      status("Stale");
      void compare(generation);
    }
  }, 1000);
  void connect();
  return () => {
    stopped = true;
    clear();
    window.clearInterval(watchdog);
    window.removeEventListener("online", connect);
    window.removeEventListener("offline", offline);
    document.removeEventListener("visibilitychange", visible);
  };
}
