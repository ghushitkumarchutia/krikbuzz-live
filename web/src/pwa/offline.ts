import type { Snapshot } from "../../../shared/contract.ts";

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("krikbuzz-public", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("cards");
    req.onerror = req.onblocked = () =>
      reject(new Error("Storage unavailable"));
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });
}

export async function saveCard(snapshot: Snapshot) {
  const {
    id,
    teams,
    status,
    lastSeq,
    lastRev,
    innings,
    battingTeam,
    target,
    score,
    predictionTarget,
    serverTimeMs,
    current,
    previous,
    roster,
    balls,
  } = snapshot;
  const card = {
    version: 1,
    id,
    teams,
    status,
    lastSeq,
    lastRev,
    innings,
    battingTeam,
    target,
    score,
    predictionTarget,
    serverTimeMs,
    current,
    previous,
    roster,
    balls: balls.slice(-60),
  };
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("cards", "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore("cards");
      const old = store.get(id);
      old.onsuccess = () => {
        const saved = old.result;
        if (
          saved?.version === 1 &&
          (saved.lastSeq > lastSeq || saved.lastRev > lastRev)
        )
          return;
        store.put(card, id);
      };
    });
  } finally {
    db.close();
  }
}
export async function loadCard(): Promise<Snapshot | undefined> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction("cards").objectStore("cards").get("demo");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const row = req.result;
        if (
          row?.version !== 1 ||
          row.id !== "demo" ||
          !row.current?.score ||
          !Array.isArray(row.current.players) ||
          !Array.isArray(row.roster) ||
          !Array.isArray(row.balls) ||
          !Number.isSafeInteger(row.lastSeq) ||
          !Number.isSafeInteger(row.lastRev) ||
          (row.balls.at(-1)?.seq ?? 0) !== row.lastSeq ||
          !Number.isFinite(row.serverTimeMs)
        )
          return resolve(undefined);
        resolve({ ...row, chat: [], leaderboard: [] });
      };
    });
  } finally {
    db.close();
  }
}
