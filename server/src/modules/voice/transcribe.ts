import { HttpError } from "../../middleware/errors.ts";
import { bounded, ProviderError } from "../ai/provider.ts";

export function audioType(body: unknown, type: string) {
  if (!Buffer.isBuffer(body) || body.length < 32)
    throw new HttpError(400, "BAD_AUDIO", "Record a longer question.");
  if (
    type === "audio/webm" &&
    body.readUInt32BE(0) === 0x1a45dfa3 &&
    body.subarray(0, 128).includes("webm")
  )
    return "webm";
  if (
    type === "audio/mp4" &&
    body.toString("ascii", 4, 8) === "ftyp" &&
    body.readUInt32BE(0) >= 16 &&
    body.readUInt32BE(0) <= body.length
  )
    return "mp4";
  throw new HttpError(415, "BAD_AUDIO", "Record WebM or MP4 audio.");
}
export async function transcribe(
  key: string | null,
  model: string,
  audio: Buffer,
  format: "webm" | "mp4",
) {
  if (!key) throw new ProviderError("configuration");
  const form = new FormData();
  form.set("model", model);
  form.set(
    "file",
    new Blob([new Uint8Array(audio)], { type: "audio/" + format }),
    "question." + format,
  );
  const start = performance.now();
  const response = await fetch(
    "https://api.openai.com/v1/audio/transcriptions",
    {
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + key },
      body: form,
      signal: AbortSignal.timeout(12000),
    },
  );
  const data = await bounded(response);
  console.info(
    JSON.stringify({
      task: "voice",
      model,
      status: response.status,
      durationMs: Math.ceil(performance.now() - start),
      seconds:
        typeof data?.usage?.seconds === "number" ? data.usage.seconds : null,
    }),
  );
  if (response.status === 400 || response.status === 422)
    throw new HttpError(
      422,
      "AUDIO_UNREADABLE",
      "Could not read the audio. Please record again.",
    );
  if (!response.ok) {
    const wait = Number(response.headers.get("retry-after"));
    throw new ProviderError(
      response.status === 429 || response.status >= 500
        ? "transient"
        : "configuration",
      Number.isFinite(wait) ? wait * 1000 : 0,
    );
  }
  if (typeof data?.text !== "string") throw new ProviderError("invalid_output");
  const transcript = data.text.trim().replace(/\s+/g, " ");
  if (!transcript || !/[\p{L}\p{N}]/u.test(transcript))
    throw new HttpError(
      422,
      "NO_SPEECH",
      "No speech detected. Try again or type a question.",
    );
  if (
    Array.from(transcript).length > 500 ||
    /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(transcript)
  )
    throw new HttpError(
      422,
      "BAD_TRANSCRIPT",
      "Record a shorter question or type it instead.",
    );
  return { transcript: transcript as string };
}
