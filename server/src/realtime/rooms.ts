import {
  setImmediate as yieldTurn,
  setTimeout as delay,
} from "node:timers/promises";
import type { Pool } from "pg";
import { WebSocket } from "ws";
import type { Heads } from "../../../shared/events.ts";
import type { Metrics } from "../observability/metrics.ts";
import { readHead } from "../modules/match/reads.ts";
import { heads } from "../modules/match/serialize.ts";
import { position, replayReader, type Stream } from "./replay.ts";

type RecordText = { key: number; through: number; json: string };
type Member = {
  socket?: WebSocket;
  since: number;
  revision?: number;
  busy: boolean;
  closed: boolean;
  initial?: Heads;
  alive: boolean;
};
type Room = {
  id: string;
  lastSeq: number;
  lastRev: number;
  members: Set<Member>;
  balls: Map<number, RecordText>;
  updates: Map<number, RecordText>;
  pending: Map<string, Promise<RecordText[]>>;
  committed: Map<number, number>;
};

function cache<T>(map: Map<number, T>, key: number, value: T) {
  map.set(key, value);
  if (map.size > 512) map.delete(map.keys().next().value!);
}

export function rooms(
  pool: Pool,
  metrics: Metrics,
  warn: (message: string) => void,
) {
  const active = new Map<string, Room>();
  const read = replayReader(pool);
  let polling = false;
  async function range(
    room: Room,
    stream: Stream,
    after: number,
    head: number,
  ) {
    const records: RecordText[] = [];
    const upper = Math.min(after + 256, head);
    for (let i = after + 1; i <= upper; i++) {
      const record = room[stream].get(i);
      if (!record) break;
      records.push(record);
    }
    if (records.length) return records;
    const key = stream + after + "-" + upper;
    const pending = room.pending.get(key);
    if (pending) return pending;
    const query = read(room.id, stream, after, upper)
      .then((frames) =>
        frames.map((frame) => {
          const record = {
            key: position(frame),
            through: frame.type === "ball" ? 0 : frame.throughSeq,
            json: JSON.stringify(frame),
          };
          const latest = stream === "balls" ? room.lastSeq : room.lastRev;
          if (record.key > latest - 512)
            cache(room[stream], record.key, record);
          return record;
        }),
      )
      .finally(() => room.pending.delete(key));
    room.pending.set(key, query);
    return query;
  }

  async function drain(room: Room, m: Member, stream: Stream, head: number) {
    const ws = m.socket!;
    let after = stream === "balls" ? m.since : m.revision!;
    while (!m.closed && after < head) {
      const records = await range(room, stream, after, head);
      for (const rec of records) {
        if (ws.bufferedAmount > 256 * 1024) {
          let previous = ws.bufferedAmount;
          let progress = Date.now();
          while (!m.closed && ws.bufferedAmount > 64 * 1024) {
            await delay(40);
            if (ws.bufferedAmount < previous) progress = Date.now();
            previous = ws.bufferedAmount;
            if (Date.now() - progress > 10000) {
              metrics.slowDisconnects++;
              ws.close(1013, "Resume from the last applied cursor");
              m.closed = true;
              return;
            }
          }
        }
        if (m.closed || ws.readyState !== WebSocket.OPEN) {
          m.closed = true;
          return;
        }
        if (rec.key !== after + 1 || rec.through > m.since)
          throw new Error("Unexpected replay gap");
        ws.send(rec.json);
        metrics.frames++;
        if (m.initial) metrics.replayed++;
        metrics.maxBufferedBytes = Math.max(
          metrics.maxBufferedBytes,
          ws.bufferedAmount,
        );
        if (stream === "balls") {
          m.since = rec.key;
          const time = room.committed.get(rec.key);
          if (!m.initial && time)
            metrics.maxCommitToEnqueueMs = Math.max(
              metrics.maxCommitToEnqueueMs,
              Date.now() - time,
            );
        } else m.revision = rec.key;
        after = rec.key;
      }
      if (after < head) await yieldTurn();
    }
  }

  function behind(room: Room, m: Member) {
    return (
      m.initial ||
      m.since < room.lastSeq ||
      (m.revision !== undefined && m.revision < room.lastRev)
    );
  }
  async function pump(room: Room, m: Member) {
    if (m.closed || !m.socket || m.busy) return;
    m.busy = true;
    try {
      while (!m.closed && behind(room, m)) {
        const initial = m.initial;
        const seq = initial?.lastSeq ?? room.lastSeq;
        const rev = initial?.lastRev ?? room.lastRev;
        await drain(room, m, "balls", seq);
        if (m.revision !== undefined) await drain(room, m, "updates", rev);
        if (initial && !m.closed) {
          m.initial = undefined;
          raise(room, await readHead(pool, room.id), "sync");
        }
      }
    } catch {
      metrics.failures++;
      warn("Replay interrupted, closing at last contiguous cursor");
      m.closed = true;
      m.socket.close(1013, "Retry from last applied cursor");
    } finally {
      m.busy = false;
      if (!m.closed && behind(room, m)) void pump(room, m);
    }
  }

  function raise(room: Room, h: Heads, source: "poll" | "redis" | "sync") {
    if (h.lastSeq <= room.lastSeq && h.lastRev <= room.lastRev) return;
    room.lastSeq = Math.max(h.lastSeq, room.lastSeq);
    room.lastRev = Math.max(h.lastRev, room.lastRev);
    if (source === "redis") metrics.redisWakes++;
    if (source === "poll") metrics.pollRepairs++;
    for (const m of room.members) void pump(room, m);
  }
  function notice(head: Heads, committedAt: number) {
    metrics.redisNotices++;
    const room = active.get(head.matchId);
    if (room) {
      if (head.lastSeq > room.lastSeq)
        cache(room.committed, head.lastSeq, committedAt);
      raise(room, head, "redis");
    }
  }
  async function poll() {
    if (polling || !active.size) return;
    polling = true;
    try {
      const { rows } = await pool.query(
        "SELECT id,last_seq,last_rev FROM matches WHERE id=ANY($1::text[])",
        [[...active.keys()]],
      );
      for (const row of rows) {
        const room = active.get(row.id);
        if (room) raise(room, heads(row), "poll");
      }
    } catch {
      metrics.failures++;
    } finally {
      polling = false;
    }
  }
  function register(id: string, since: number, revision?: number) {
    const room: Room = active.get(id) ?? {
      id,
      lastSeq: 0,
      lastRev: 0,
      members: new Set(),
      balls: new Map(),
      updates: new Map(),
      pending: new Map(),
      committed: new Map(),
    };
    active.set(id, room);
    const m: Member = {
      since,
      revision,
      busy: false,
      closed: false,
      alive: true,
    };
    room.members.add(m);
    function remove() {
      if (!room.members.delete(m)) return;
      if (m.socket) metrics.sockets--;
      m.closed = true;
      if (!room.members.size) active.delete(id);
    }
    function attach(socket: WebSocket, head: Heads) {
      m.initial = head;
      m.socket = socket;
      metrics.sockets++;
      socket.once("close", remove);
      socket.on("error", () => socket.terminate());
      socket.on("pong", () => {
        m.alive = true;
      });
      socket.on("message", () => socket.close(1008, "Read-only feed"));
      raise(room, head, "sync");
      void pump(room, m);
    }
    return { attach, remove };
  }
  function heartbeat() {
    for (const room of active.values())
      for (const m of room.members) {
        if (!m.socket) continue;
        if (!m.alive || m.closed) m.socket.terminate();
        else if (m.socket.readyState === WebSocket.OPEN) {
          m.alive = false;
          m.socket.ping();
        }
      }
  }
  function close() {
    for (const room of active.values())
      for (const m of room.members) {
        m.closed = true;
        m.socket?.close(1012, "Hub restarting");
        const socket = m.socket;
        if (socket) setTimeout(() => socket.terminate(), 500).unref();
      }
  }
  return { poll, notice, register, heartbeat, close };
}
