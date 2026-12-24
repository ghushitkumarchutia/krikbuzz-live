import { Voice } from "./Voice.tsx";
import { useState } from "react";
import { request, RequestError } from "../../services/api.ts";

export function Ask({
  id,
  token,
  voice,
  live,
}: {
  id: string;
  token?: string;
  voice?: boolean;
  live: boolean;
}) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tooLong = Array.from(question).length > 500;
  function edit(text: string) {
    setQuestion(text);
    setError("");
    setAnswer("");
  }
  async function submit() {
    if (!live || busy || !question.trim() || tooLong) return;
    setBusy(true);
    setError("");
    setAnswer("");
    try {
      const result = await request<{ answer: string }>(
        "matches/" + encodeURIComponent(id) + "/ask",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { authorization: "Bearer " + token } : {}),
          },
          body: JSON.stringify({ question }),
        },
      );
      setAnswer(result.answer);
    } catch (e) {
      setError(
        e instanceof RequestError && e.status === 429
          ? "Question limit reached. Retry in " + e.retryAfter + " seconds."
          : e instanceof Error
            ? e.message
            : "Could not get an answer. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label='Ask the match'
      className='rounded-2xl border border-pine/15 bg-white p-4 sm:p-5'
    >
      <h2 className='text-lg font-bold tracking-tight'>Ask the match</h2>
      <div className='mt-2 flex flex-wrap gap-x-2'>
        {[
          "Who is the top scorer?",
          "What is the run rate?",
          "What happened on the last ball?",
        ].map((title) => (
          <button
            className='my-1 min-h-11 cursor-pointer rounded-xl bg-mist px-3 text-left text-sm font-semibold text-grass hover:bg-lime'
            key={title}
            disabled={busy}
            onClick={() => {
              edit(title);
              document.getElementById("ask-question")?.focus();
            }}
          >
            {title}
          </button>
        ))}
      </div>
      {token && voice && (
        <Voice
          id={id}
          token={token}
          disabled={!live || busy}
          draft={question}
          edit={edit}
        />
      )}
      {!token && (
        <p className='mt-2 text-sm'>Sign in as a fan to record a question.</p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className='mt-3 block text-sm font-bold' htmlFor='ask-question'>
          Your question
        </label>
        <textarea
          id='ask-question'
          rows={2}
          className='mt-2 block w-full resize-y rounded-xl border border-pine/50 px-3 py-2 focus-visible:outline-2 focus-visible:outline-grass'
          readOnly={busy}
          value={question}
          onChange={(e) => edit(e.target.value)}
          aria-invalid={tooLong}
          aria-describedby='ask-policy ask-status'
        />
        <p id='ask-policy' className='mt-2 text-xs leading-5 text-ink/75'>
          Ask one question in up to 500 characters. OpenAI interprets it.
          Figures come from the recorded deliveries.
        </p>
        <button
          className='mt-3 min-h-11 w-full cursor-pointer rounded-xl bg-pine px-4 font-bold text-white disabled:cursor-default disabled:bg-pine/75'
          disabled={!live || busy || tooLong || !question.trim()}
        >
          Ask the match
        </button>
      </form>
      <div id='ask-status' role='status' className='mt-2 text-sm font-medium'>
        {busy
          ? "Checking match records…"
          : tooLong
            ? "Shorten your question to 500 characters."
            : error || (!live ? "Waiting for the live match." : "")}
        {answer && (
          <p className='mt-3 rounded-xl bg-lime/35 p-3 leading-6 wrap-anywhere'>
            {answer}
          </p>
        )}
      </div>
    </section>
  );
}
