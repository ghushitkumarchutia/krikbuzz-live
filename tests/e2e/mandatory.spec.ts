import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { WebSocket } from "ws";
import { readFileSync } from "node:fs";
import { registration } from "../support.ts";
import spec from "../fixtures/contract.json" with { type: "json" };

test("C1 local HTTPS and raw WSS exercise the mandatory contract through Caddy", async ({
  request,
  baseURL,
}, info) => {
  test.skip(
    info.project.name !== "chromium",
    "One protocol check across both hubs",
  );
  const origin = new URL(baseURL!);
  expect(origin.origin).toBe("https://localhost:8443");
  const id = spec.matches.requiredId;
  const path = (p: string) => p.replace(":id", id);
  const credentials = registration();
  const signup = await request.post(spec.signup.path, { data: credentials });
  expect(signup.status()).toBe(200);
  const { email, password } = credentials;
  const login = await request.post(spec.login.path, {
    data: { email, password },
  });
  const { token, user } = await login.json();
  expect(user.role).toBe("fan");
  const headers = { authorization: "Bearer " + token };
  const list = await (await request.get(spec.matches.path)).json();
  const match = list.matches.find((m: { id: string }) => m.id === id);
  expect(match.lastSeq).toBeGreaterThan(0);
  const since = Math.max(0, match.lastSeq - 2);
  const url = path(spec.balls.path).replace("<seq>", String(since));
  const { balls } = await (await request.get(url)).json();
  expect(balls[0].seq).toBe(since + 1);
  const socket = new WebSocket(
    origin.origin.replace("https:", "wss:") +
      spec.socket.path.replace("<id>", id).replace("<seq>", String(since)),
    {
      ca: readFileSync(".local/caddy-root.crt"),
      handshakeTimeout: 5000,
    },
  );
  const frames: unknown[] = [];
  socket.on("message", (bytes) => frames.push(JSON.parse(bytes.toString())));
  try {
    await once(socket, "open");
    await expect.poll(() => frames.length).toBeGreaterThanOrEqual(balls.length);
    expect(frames.slice(0, balls.length)).toEqual(balls);
    expect(
      (
        await request.get(path(spec.balls.path).replace("<seq>", "-1"))
      ).status(),
    ).toBe(400);
    expect(
      (
        await request.get(
          spec.balls.path.replace(":id", "missing").replace("<seq>", "0"),
        )
      ).status(),
    ).toBe(404);
    const prediction = {
      ...match.predictionTarget,
      bucket: spec.predictions.buckets[1],
    };
    const accepted = await request.post(path(spec.predictions.path), {
      headers,
      data: prediction,
    });
    if (accepted.status() === 409) {
      const state = await (await request.get("/api/matches/demo/state")).json();
      expect(
        (
          await request.post(path(spec.predictions.path), {
            headers,
            data: { ...state.predictionTarget, bucket: prediction.bucket },
          })
        ).status(),
      ).toBe(200);
    } else expect(accepted.status()).toBe(200);
    expect(
      (
        await request.post(path(spec.predictions.path), {
          headers,
          data: { ...prediction, bucket: "6-10" },
        })
      ).status(),
    ).toBe(400);
    const board = await request.get(path(spec.leaderboard.path));
    expect(Object.keys(await board.json())).toEqual([
      spec.leaderboard.envelope,
    ]);
    expect(
      (await request.post(path(spec.simulate.path), { headers })).status(),
    ).toBe(403);
    expect(
      (
        await request.post(path(spec.chat.path), { data: { text: "Guest" } })
      ).status(),
    ).toBe(401);
    const invalid = await request.post(path(spec.chat.path), {
      headers,
      data: { text: "  " },
    });
    expect(invalid.status()).toBe(400);
    const unsupported = await request.post(path(spec.ask.path), {
      data: { question: "Who will win the match?" },
    });
    expect(await unsupported.json()).toEqual({ answer: spec.ask.refusal });
    await expect
      .poll(() => frames.length, { timeout: 7000 })
      .toBeGreaterThan(balls.length);
    for (const [i, f] of frames.entries())
      expect(f).toMatchObject({
        type: "ball",
        matchId: id,
        seq: since + i + 1,
      });
  } finally {
    socket.terminate();
  }
});
