import { randomUUID, createHash } from "node:crypto";
import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import { isIP } from "node:net";
import type { Duplex } from "node:stream";
import type { Pool } from "pg";
import { WebSocketServer } from "ws";
import type { config } from "../config/env.ts";
import { transaction } from "../database/postgres.ts";
import { HttpError } from "../middleware/errors.ts";
import { reserve } from "../middleware/limits.ts";
import { readHead } from "../modules/match/reads.ts";
import { cursor } from "./replay.ts";
import type { rooms } from "./rooms.ts";

function parse(req: IncomingMessage, origin: string) {
  if (
    req.method !== "GET" ||
    req.httpVersion !== "1.1" ||
    req.headers.upgrade?.toLowerCase() !== "websocket" ||
    req.headers["sec-websocket-version"] !== "13" ||
    req.headers["sec-websocket-protocol"] ||
    !/^[+/0-9A-Za-z]{22}==$/.test(req.headers["sec-websocket-key"] ?? "")
  )
    throw new HttpError(400, "HANDSHAKE", "Invalid WebSocket request.");
  if (req.headers.origin !== undefined && req.headers.origin !== origin)
    throw new HttpError(403, "ORIGIN", "Origin not permitted.");
  if (req.url?.split("?")[0] !== "/ws")
    throw new HttpError(404, "NOT_FOUND", "Route not found.");
  const params = new URL(req.url, "http://localhost").searchParams;
  for (const k of params.keys())
    if (
      !["matchId", "since", "updatesSince"].includes(k) ||
      params.getAll(k).length !== 1
    )
      throw new HttpError(400, "INVALID_QUERY", "Invalid query.");
  const id = params.get("matchId");
  if (!id || id.length > 64 || id.includes("\0"))
    throw new HttpError(400, "MATCH_ID", "Invalid match ID.");
  return {
    id,
    since: cursor(params.get("since") ?? undefined),
    revision: params.has("updatesSince")
      ? cursor(params.get("updatesSince"))
      : undefined,
  };
}

async function acquire(pool: Pool, ip: string, scope: string) {
  const key = createHash("sha256").update(ip).digest("hex");
  await transaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      key,
    ]);
    const allowed = await client.query(
      `INSERT INTO rate_windows(scope,key,window_start,hits,expires_at)
      SELECT $1,$2,now(),1,now()+interval '60 seconds'
      WHERE (SELECT count(*) FROM rate_windows WHERE key=$2 AND scope LIKE 'socket/%'
        AND expires_at>clock_timestamp())<150`,
      [scope, key],
    );
    if (!allowed.rowCount)
      throw new HttpError(429, "CAPACITY", "Too many sockets.", 20);
  });
}

export function upgrades(
  server: Server,
  pool: Pool,
  settings: ReturnType<typeof config>,
  hub: ReturnType<typeof rooms>,
) {
  const wss = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: 1024,
  });
  const names = new WeakMap<IncomingMessage, string>();
  wss.on("headers", (headers, req) =>
    headers.push("X-Connection-Id: " + names.get(req)),
  );
  const leases = new Set<string>();
  let stopped = false;
  async function upgrade(req: IncomingMessage, socket: Duplex, buffer: Buffer) {
    const name = settings.instance + "-" + randomUUID();
    const scope = "socket/" + name;
    let member: ReturnType<typeof hub.register> | undefined;
    function release() {
      member?.remove();
      if (leases.delete(scope))
        void pool
          .query("DELETE FROM rate_windows WHERE scope=$1", [scope])
          .catch(() => {});
    }
    const deadline = setTimeout(() => socket.destroy(), 5000);
    socket.on("error", () => socket.destroy());
    socket.once("close", release);
    try {
      const { id, since, revision } = parse(req, settings.origin);
      const forwarded = req.headers["x-forwarded-for"]
        ?.toString()
        .split(",")
        .at(-1)
        ?.trim();
      const ip =
        settings.trustProxy && forwarded && isIP(forwarded)
          ? forwarded
          : (req.socket.remoteAddress ?? "unknown");
      await reserve(pool, "handshake", ip, 300, 60);
      await acquire(pool, ip, scope);
      leases.add(scope);
      if (stopped || socket.destroyed) return release();
      member = hub.register(id, since, revision);
      const head = await readHead(pool, id);
      if (since > head.lastSeq || (revision ?? 0) > head.lastRev)
        throw new HttpError(
          400,
          "BAD_CURSOR",
          "Cursor exceeds the match head.",
        );
      if (stopped || socket.destroyed) {
        release();
        socket.destroy();
        return;
      }
      names.set(req, name);
      wss.handleUpgrade(req, socket, buffer, (ws) => member!.attach(ws, head));
    } catch (error) {
      release();
      if (socket.destroyed) return;
      const problem =
        error instanceof HttpError
          ? error
          : new HttpError(503, "UNAVAILABLE", "Retry shortly.");
      const body = JSON.stringify({
        error: { code: problem.code, message: problem.message },
      });
      const retry = problem.retryAfter
        ? "Retry-After: " + problem.retryAfter + "\r\n"
        : "";
      socket.end(
        "HTTP/1.1 " +
          problem.status +
          " " +
          STATUS_CODES[problem.status] +
          "\r\nConnection: close\r\n" +
          "Content-Type: application/json\r\nX-Request-Id: " +
          name +
          "\r\n" +
          retry +
          "Content-Length: " +
          Buffer.byteLength(body) +
          "\r\n\r\n" +
          body,
      );
    } finally {
      clearTimeout(deadline);
    }
  }
  server.on("upgrade", upgrade);
  const poll = setInterval(hub.poll, settings.pollMs);
  const ping = setInterval(() => {
    hub.heartbeat();
    if (leases.size)
      void pool
        .query(
          `UPDATE rate_windows SET expires_at=now()+interval '60 seconds'
      WHERE scope=ANY($1::text[])`,
          [[...leases]],
        )
        .catch(() => {});
  }, 20000);
  return () => {
    stopped = true;
    clearInterval(poll);
    clearInterval(ping);
    server.off("upgrade", upgrade);
    hub.close();
    wss.close();
  };
}
