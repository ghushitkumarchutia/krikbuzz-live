import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect } from "node:tls";
import { once } from "node:events";
import { test } from "@playwright/test";

export const local = test.extend({
  launchOptions: async ({ browserName }, use) => {
    if (browserName !== "chromium") return use({});
    const socket = connect(8443, {
      host: "localhost",
      servername: "localhost",
      ca: readFileSync(".local/caddy-root.crt"),
      timeout: 5000,
    });
    let hash: string;
    try {
      await once(socket, "secureConnect");
      const key = socket
        .getPeerX509Certificate()!
        .publicKey.export({ type: "spki", format: "der" });
      hash = createHash("sha256").update(key).digest("base64");
    } finally {
      socket.destroy();
    }
    await use({ args: ["--ignore-certificate-errors-spki-list=" + hash] });
  },
});
