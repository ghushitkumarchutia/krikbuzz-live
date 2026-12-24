import type { Card, Delivery, Snapshot } from "../../../../shared/contract.ts";
import type { Ball, Update } from "../../../../shared/events.ts";

export function patchLine(
  items: Delivery[],
  seq: number,
  line: string,
): Delivery[] {
  return items.map((b) =>
    b.seq === seq ? { ...b, commentary: line, commentaryStatus: "ready" } : b,
  );
}

export function matchReducer(data: Snapshot, event: Ball | Update): Snapshot {
  if (event.matchId !== data.id) return data;
  if (event.type !== "ball") {
    if (event.rev !== data.lastRev + 1 || event.throughSeq > data.lastSeq)
      return data;
    const balls =
      event.type === "commentary"
        ? patchLine(data.balls, event.payload.ballSeq, event.payload.line)
        : data.balls;
    const chat =
      event.type === "chat" && !data.chat.some((m) => m.id === event.payload.id)
        ? [...data.chat.slice(-49), event.payload]
        : data.chat;
    const update = (card: Card) =>
      event.type === "summary" && card.innings === event.payload.innings
        ? { ...card, recap: event.payload, summaryFailed: false }
        : card;
    return {
      ...data,
      current: update(data.current),
      previous: data.previous && update(data.previous),
      lastRev: event.rev,
      balls,
      chat,
    };
  }
  if (event.seq !== data.lastSeq + 1) return data;
  const next = event.innings !== data.current.innings;
  const { battingTeam, target, result, ...score } = event.score;
  const players = next
    ? data.roster
        .filter((p) => p.team === battingTeam)
        .map((p) => ({ id: p.id, name: p.name, runs: 0, out: false }))
    : data.current.players;
  const card: Card = {
    innings: event.innings,
    battingTeam,
    target,
    result,
    score,
    extras: (next ? 0 : data.current.extras) + event.extras,
    players: players.map((p) =>
      p.id === event.batterId
        ? { ...p, runs: p.runs + event.batRuns, out: event.wicket }
        : p,
    ),
  };
  return {
    ...data,
    lastSeq: event.seq,
    innings: event.innings,
    battingTeam,
    target,
    score,
    predictionTarget: event.predictionTarget,
    serverTimeMs: event.generatedAtMs,
    previous: next ? data.current : data.previous,
    current: card,
    balls: [
      ...data.balls.slice(-59),
      { ...event, commentary: null, commentaryStatus: "pending" },
    ],
  };
}

export function sequence(
  initial: Snapshot,
  apply: (data: Snapshot, event: Ball | Update) => void,
) {
  let data = initial;
  const future = new Map<number, Ball>();
  function accept(event: Ball | Update) {
    data = matchReducer(data, event);
    apply(data, event);
  }
  function receive(event: Ball | Update): "ok" | "gap" | "reconnect" {
    if (event.matchId !== data.id) return "reconnect";
    if (event.type !== "ball") {
      if (
        !Number.isSafeInteger(event.rev) ||
        event.rev > data.lastRev + 1 ||
        event.throughSeq > data.lastSeq
      )
        return "reconnect";
      if (event.rev === data.lastRev + 1) accept(event);
      return "ok";
    }
    if (!Number.isSafeInteger(event.seq)) return "reconnect";
    if (event.seq <= data.lastSeq) return "ok";
    if (event.seq !== data.lastSeq + 1) {
      if (future.size >= 128) {
        future.clear();
        return "reconnect";
      }
      future.set(event.seq, event);
      return "gap";
    }
    accept(event);
    while (future.has(data.lastSeq + 1)) {
      const ball = future.get(data.lastSeq + 1)!;
      future.delete(ball.seq);
      accept(ball);
    }
    return future.size ? "gap" : "ok";
  }
  function syncCommentary(rows: Delivery[], closed?: Card | null) {
    const items = new Map(rows.map((row) => [row.seq, row]));
    const balls = data.balls.map((ball) => {
      const row = items.get(ball.seq);
      if (!row || ball.commentary || row.matchId !== ball.matchId) return ball;
      return {
        ...ball,
        commentary: row.commentary,
        commentaryStatus: row.commentaryStatus,
      };
    });
    const previous =
      closed &&
      data.previous?.innings === closed.innings &&
      !data.previous.recap
        ? { ...data.previous, summaryFailed: closed.summaryFailed }
        : data.previous;
    data = { ...data, balls, previous };
  }
  function restoreChat(snapshot: Snapshot) {
    if (snapshot.id !== data.id) return;
    const chat = [
      ...snapshot.chat.filter((m) => m.rev <= data.lastRev),
      ...data.chat.filter((m) => m.rev > snapshot.lastRev),
    ].slice(-50);
    data = { ...data, chat };
  }
  return { receive, restoreChat, syncCommentary, current: () => data };
}
