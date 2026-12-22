import { spawn } from "node:child_process";

const processes = [
  spawn(process.execPath, ["--watch", "server/src/workers/main.ts"], {
    stdio: "inherit",
  }),
  spawn(process.execPath, ["--watch", "server/src/main.ts"], {
    stdio: "inherit",
  }),
  spawn(process.execPath, ["node_modules/vite/bin/vite.js"], {
    stdio: "inherit",
  }),
];

function stop() {
  for (const child of processes)
    if (child.exitCode === null) child.kill("SIGTERM");
}

for (const child of processes) {
  child.on("exit", (code) => {
    if (code) process.exitCode = code;
    stop();
  });
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
