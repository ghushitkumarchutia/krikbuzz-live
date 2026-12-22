import { test } from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import { fixture, localDatabase } from "../support.ts";
import { launch, observe, until } from "../hubs.ts";
import { simulate } from "../../server/src/modules/match/simulate.ts";
import { WebSocket } from "ws";

test(
  "R3 stopped consumer does not stall a live peer and can resume after 1013",
  { timeout: 45000 },
  async (t) => {
    const pool = localDatabase(),
      owner = localDatabase(true);
    const { id, remove } = await fixture(owner);
    const hub = await launch(pool, "slow-test");
    t.after(async () => {
      await hub.close();
      await remove();
      await pool.end();
      await owner.end();
    });
    const total = 30000;
    await owner.query(
      `INSERT INTO balls(match_id,seq,innings,over_no,delivery,batter_id,bowler_id,kind,bat_runs,extras,
    runs,legal,wicket,generated_at,score,prediction_target)
    SELECT $1,i,1,1,i,1,22,'wide',0,1,1,false,false,now(),
    jsonb_build_object('runs',i,'wickets',0,'overs','0.0','legalBalls',0,'runRate',null,'status','active',
    'battingTeam','RIV','target',null,'result',null),'{"innings":1,"over":2}'
    FROM generate_series(1,$2::int) i`,
      [id, total],
    );
    await owner.query("UPDATE matches SET last_seq=$2 WHERE id=$1", [
      id,
      total,
    ]);
    await owner.query(
      "UPDATE innings SET runs=$2,extras=$2,first_seq=1,last_seq=$2::int WHERE match_id=$1",
      [id, total],
    );
    await owner.query(
      "UPDATE overs SET state='started',runs=$2,first_seq=1,last_seq=$2::int WHERE match_id=$1",
      [id, total],
    );
    await owner.query(
      "INSERT INTO overs (match_id,innings,over_no,state) VALUES ($1,1,2,'open')",
      [id],
    );
    const path = hub.url + "matchId=" + id + "&since=";
    const slow = new WebSocket(path + "0");
    let cursor = 0;
    let valid = true;
    slow.on("message", (chunk) => {
      if (JSON.parse(chunk.toString()).seq !== ++cursor) valid = false;
    });
    await once(slow, "open");
    slow.pause();
    const live = observe(path + total);
    await once(live.socket, "open");
    await until(() => hub.metrics.maxBufferedBytes > 262144, 10000);
    const start = performance.now();
    await simulate(pool, id, { outcome: 0, notify: hub.redis.notify });
    await until(() => live.frames.length === 1);
    assert.ok(performance.now() - start < 1000);
    const closed = once(slow, "close");
    await until(() => hub.metrics.slowDisconnects === 1, 15000);
    slow.resume();
    assert.equal((await closed)[0], 1013);
    assert.ok(valid && cursor < total);
    const resumed = observe(path + cursor);
    await until(() => resumed.frames.length >= total - cursor + 1, 15000);
    assert.ok(
      resumed.frames.every(
        (event, i) => event.type === "ball" && event.seq === cursor + i + 1,
      ),
    );
    resumed.socket.close();
    live.socket.close();
  },
);
