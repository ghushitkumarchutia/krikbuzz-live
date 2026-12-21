import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { generateVAPIDKeys } from "web-push";

test(
  "Day 1 dependency check accepts a raw loopback WebSocket upgrade",
  { timeout: 5000 },
  async () => {
    const server = new WebSocketServer({
      host: "127.0.0.1",
      port: 0,
      perMessageDeflate: false,
    });
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const socket = new WebSocket("ws://127.0.0.1:" + address.port);
    try {
      await once(socket, "open");
      assert.equal(socket.readyState, WebSocket.OPEN);
      assert.equal(server.clients.size, 1);
    } finally {
      socket.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

test("Day 1 web-push v4 ESM exports generate the required key pair locally", () => {
  const keys = generateVAPIDKeys();
  assert.equal(Buffer.from(keys.publicKey, "base64url").length, 65);
  assert.equal(Buffer.from(keys.privateKey, "base64url").length, 32);
});
