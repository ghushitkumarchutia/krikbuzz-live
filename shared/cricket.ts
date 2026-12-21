export const buckets = ["0–5", "6–10", "11+"] as const;
export type Bucket = (typeof buckets)[number];
