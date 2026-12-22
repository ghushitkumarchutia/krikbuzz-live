export function counters() {
  return {
    sockets: 0,
    redisNotices: 0,
    redisWakes: 0,
    pollRepairs: 0,
    frames: 0,
    replayed: 0,
    slowDisconnects: 0,
    failures: 0,
    maxBufferedBytes: 0,
    maxCommitToEnqueueMs: 0,
  };
}
export type Metrics = ReturnType<typeof counters>;
