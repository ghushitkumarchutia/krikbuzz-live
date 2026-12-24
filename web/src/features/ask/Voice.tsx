import { useEffect, useRef, useState } from "react";
import { request } from "../../services/api.ts";
import { record, recordingType } from "./recorder.ts";

export function Voice({
  id,
  token,
  disabled,
  edit,
  draft,
}: {
  id: string;
  token: string;
  disabled: boolean;
  edit: (text: string) => void;
  draft: string;
}) {
  const [message, setMessage] = useState("");
  const [phase, setPhase] = useState<
    "idle" | "permission" | "recording" | "upload"
  >("idle");
  const [seconds, setSeconds] = useState(0);
  const active = useRef<AbortController | null>(null);
  const stop = useRef<() => void>(() => {});
  const original = useRef(draft);
  original.current = draft;
  function cancel() {
    active.current?.abort();
    active.current = null;
    setPhase("idle");
    setMessage("");
  }
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) cancel();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", cancel);
    return () => {
      active.current?.abort();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", cancel);
    };
  }, []);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled]);
  async function begin() {
    if (active.current || disabled) return;
    const ctl = new AbortController();
    active.current = ctl;
    const { signal } = ctl;
    setMessage("");
    setPhase("permission");
    setSeconds(0);
    try {
      const body = await record(signal, setSeconds, (end) => {
        stop.current = end;
        setPhase("recording");
      });
      signal.throwIfAborted();
      setPhase("upload");
      const { transcript } = await request<{ transcript: string }>(
        "matches/" + encodeURIComponent(id) + "/voice",
        {
          method: "POST",
          body,
          signal,
          headers: {
            authorization: "Bearer " + token,
            "Content-Type": body.type,
          },
        },
        17000,
      );
      if (signal.aborted) return;
      if (original.current !== draft) {
        setMessage("Your typed draft was kept. Transcript: " + transcript);
        return;
      }
      edit(transcript);
      setMessage("Review or edit your transcript, then choose Ask the match.");
    } catch (error) {
      if (!signal.aborted)
        setMessage(
          error instanceof DOMException
            ? "Microphone unavailable. Check site permissions or type your question."
            : error instanceof Error
              ? error.message
              : "Unable to record. Try typing.",
        );
    } finally {
      if (!signal.aborted) {
        active.current = null;
        setPhase("idle");
      }
    }
  }
  if (!recordingType())
    return (
      <p className='mt-2 text-sm'>
        Voice recording unavailable. Type your question.
      </p>
    );
  return (
    <div className='mt-3 rounded-xl bg-mist px-3 py-2 text-sm'>
      <div className='flex flex-wrap gap-3 font-bold text-grass'>
        {phase === "idle" ? (
          <button
            type='button'
            className='min-h-11 cursor-pointer underline disabled:opacity-60'
            disabled={disabled}
            onClick={begin}
          >
            Record question
          </button>
        ) : (
          <>
            {phase === "recording" && (
              <button
                type='button'
                className='min-h-11 cursor-pointer underline'
                onClick={() => stop.current()}
              >
                Stop recording
              </button>
            )}
            <button
              type='button'
              className='min-h-11 cursor-pointer underline'
              onClick={cancel}
            >
              Cancel voice
            </button>
          </>
        )}
      </div>
      <p role='status' className='wrap-anywhere'>
        {phase === "permission"
          ? "Waiting for microphone permission…"
          : phase === "recording"
            ? "Recording · " + seconds + " / 12 s"
            : phase === "upload"
              ? "Transcribing…"
              : message ||
                "Up to 12 seconds. Stopping sends audio to OpenAI for transcription and replaces your question."}
      </p>
    </div>
  );
}
