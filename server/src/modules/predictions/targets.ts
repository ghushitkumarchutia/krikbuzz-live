import { buckets, type Bucket } from "../../../../shared/cricket.ts";

export { buckets, type Bucket };

export function bucketFor(runs: number): Bucket {
  if (!Number.isSafeInteger(runs) || runs < 0)
    throw new RangeError("Invalid over total");
  return runs <= 5 ? buckets[0] : runs <= 10 ? buckets[1] : buckets[2];
}

export function pointsFor(pick: Bucket, runs: number) {
  if (!buckets.includes(pick)) throw new RangeError("Invalid bucket");
  const delta = Math.abs(
    buckets.indexOf(pick) - buckets.indexOf(bucketFor(runs)),
  );
  return delta === 0 ? 10 : delta === 1 ? 3 : 0;
}
