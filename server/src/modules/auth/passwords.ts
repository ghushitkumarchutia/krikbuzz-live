import { argon2id, hash, verify } from "argon2";
import { HttpError } from "../../middleware/errors.ts";

let active = 0;
const waiting: (() => void)[] = [];

async function bounded<T>(operation: () => Promise<T>) {
  if (active < 2) active++;
  else {
    if (waiting.length >= 8)
      throw new HttpError(503, "BUSY", "Try again shortly.", 1);
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await operation();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export const hashPassword = (password: string) =>
  bounded(() =>
    hash(password, {
      type: argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    }),
  );

export const verifyPassword = (encoded: string, password: string) =>
  bounded(() => verify(encoded, password));
