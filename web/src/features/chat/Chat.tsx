import { useEffect, useRef, useState } from "react";
import type { AuthResponse } from "../../../../shared/contract.ts";
import type { ChatMessage } from "../../../../shared/events.ts";
import { request, RequestError } from "../../services/api.ts";

type Props = {
  id: string;
  messages: ChatMessage[];
  session: AuthResponse | null;
  live: boolean;
  login: () => void;
  visible: boolean;
};

export function Chat({ id, messages, session, live, login, visible }: Props) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [wait, setWait] = useState(0);
  const [paused, setPaused] = useState<ChatMessage[]>();
  const [receipts, setReceipts] = useState<ChatMessage[]>([]);
  const retry = useRef<{ key: string; text: string } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const latest = messages.at(-1)?.rev ?? 0;
  const confirmed = [
    ...messages,
    ...receipts.filter(
      (r) => r.rev > latest && !messages.some((m) => m.id === r.id),
    ),
  ];
  const shown = paused ?? confirmed;
  const last = shown.at(-1)?.id;
  useEffect(() => {
    const node = list.current;
    if (node && !paused) node.scrollTop = node.scrollHeight;
  }, [last, paused, visible]);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(
      () => setWait((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [wait]);
  async function send() {
    if (
      !session ||
      busy ||
      wait ||
      !live ||
      !draft.trim() ||
      Array.from(draft).length > 500
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    if (retry.current?.text !== draft)
      retry.current = { key: crypto.randomUUID(), text: draft };
    try {
      const { message } = await request<{ message: ChatMessage }>(
        "matches/" + encodeURIComponent(id) + "/chat",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            authorization: "Bearer " + session.token,
            "Idempotency-Key": retry.current.key,
          },
          body: JSON.stringify({ text: draft }),
        },
      );
      setReceipts((items) => [
        ...items.filter((item) => item.id !== message.id).slice(-4),
        message,
      ]);
      setDraft("");
      retry.current = null;
      setNotice("Message posted.");
    } catch (e) {
      if (e instanceof RequestError && e.status === 429)
        setWait(e.retryAfter || 1);
      setError(
        e instanceof Error
          ? e.message
          : "Unable to confirm your message. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const length = Array.from(draft).length;
  return (
    <section
      aria-label='Fan chat'
      className='rounded-2xl border border-ink/10 bg-white px-4 py-3 sm:px-5'
    >
      <div className='flex flex-wrap items-center justify-between gap-1'>
        <h2 className='text-lg font-bold tracking-tight'>Fan chat</h2>
        <button
          className='min-h-11 cursor-pointer text-sm font-bold text-grass hover:underline'
          onClick={() => setPaused(paused ? undefined : confirmed)}
        >
          {paused ? "Follow chat" : "Pause chat"}
        </button>
      </div>
      <ol
        ref={list}
        aria-label='Approved messages'
        tabIndex={0}
        onScroll={(e) => {
          const node = e.currentTarget;
          if (
            !paused &&
            node.scrollHeight - node.clientHeight - node.scrollTop > 16
          )
            setPaused(confirmed);
        }}
        className='max-h-64 overflow-y-auto overscroll-contain border-y border-ink/10 text-sm focus-visible:outline-2 focus-visible:outline-grass'
      >
        {!shown.length && (
          <li className='py-5 text-ink/75'>
            No messages yet. Start the conversation.
          </li>
        )}
        {shown.map((m) => (
          <li key={m.id} className='border-b border-ink/5 py-2.5 last:border-0'>
            <div className='flex items-baseline justify-between gap-2'>
              <strong dir='auto' className='wrap-anywhere text-grass'>
                {m.name}
                {session?.user.id === m.userId ? " (you)" : ""}
              </strong>
              <time
                className='shrink-0 text-xs text-ink/70'
                dateTime={new Date(m.sentAtMs).toISOString()}
              >
                {new Date(m.sentAtMs).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            </div>
            <p dir='auto' className='mt-1 whitespace-pre-wrap wrap-anywhere'>
              {m.text}
            </p>
          </li>
        ))}
      </ol>
      {session?.user.role === "fan" ? (
        <form
          className='mt-3'
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <div className='flex justify-between gap-2 text-sm'>
            <label className='font-bold' htmlFor='fan-message'>
              Your message
            </label>
            <span aria-hidden='true'>{length}/500</span>
          </div>
          <textarea
            id='fan-message'
            rows={2}
            className='mt-2 block w-full resize-y rounded-xl border border-pine/50 px-3 py-2 focus-visible:outline-2 focus-visible:outline-grass'
            value={draft}
            readOnly={busy}
            onChange={(e) => {
              setDraft(e.target.value);
              setError("");
              setNotice("");
            }}
            aria-describedby='chat-policy chat-status'
            aria-invalid={length > 500}
          />
          <p id='chat-policy' className='mt-2 text-xs leading-5 text-ink/75'>
            Up to 500 characters. OpenAI checks each message before it appears
            publicly.
          </p>
          <div
            id='chat-status'
            role='status'
            className='my-2 text-sm font-medium'
          >
            {!live
              ? "Waiting for live chat to reconnect."
              : length > 500
                ? "Shorten your message to 500 characters."
                : busy
                  ? "Checking message…"
                  : error || notice}
          </div>
          <button
            className='min-h-11 w-full cursor-pointer rounded-xl bg-pine px-3 text-sm font-bold text-white disabled:cursor-default disabled:bg-pine/75'
            disabled={
              !live || busy || wait > 0 || !draft.trim() || length > 500
            }
          >
            {wait ? "Send again in " + wait + "s" : "Send message"}
          </button>
        </form>
      ) : session ? (
        <p className='py-3 text-sm'>Only fans can post.</p>
      ) : (
        <button
          onClick={login}
          className='mt-2 min-h-11 cursor-pointer font-bold text-grass underline'
        >
          Sign in to chat
        </button>
      )}
    </section>
  );
}
