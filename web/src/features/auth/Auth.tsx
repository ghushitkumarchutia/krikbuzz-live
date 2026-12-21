import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { AuthResponse } from "../../../../shared/contract.ts";
import { RequestError, request } from "../../services/api.ts";
import type { AccountView } from "./session.ts";

type AuthProps = {
  initialView: AccountView;
  session: AuthResponse | null;
  onSession: (session: AuthResponse | null) => void;
  onClose: () => void;
};

const inputStyle =
  "mt-1 block h-12 w-full rounded-xl border border-ink/30 px-3 text-base font-normal focus:border-grass focus:outline-2 focus:outline-grass";

export function Auth({ initialView, session, onSession, onClose }: AuthProps) {
  const [signup, setSignup] = useState(initialView === "signup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  useEffect(() => {
    heading.current?.focus();
  }, [session, signup]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (session) {
        await request("auth/logout", {
          method: "POST",
          headers: { Authorization: "Bearer " + session.token },
        });
        setSignup(false);
        onSession(null);
      } else {
        const password = String(form.get("password"));
        if ([...password].length < 15 || [...password].length > 128) {
          throw new Error("Use a password of 15 to 128 characters.");
        }
        const credentials = {
          email: String(form.get("email")).trim(),
          password,
        };
        const result = await request<AuthResponse>(
          signup ? "auth/signup" : "auth/login",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              signup
                ? { ...credentials, name: String(form.get("name")).trim() }
                : credentials,
            ),
          },
        );
        setVisible(false);
        onSession(result);
      }
    } catch (cause) {
      if (session && cause instanceof RequestError && cause.status === 401) {
        onSession(null);
        setSignup(false);
      }
      setError(cause instanceof Error ? cause.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby='auth-title'
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className='fixed inset-0 m-auto max-h-[92dvh] w-[min(92vw,27rem)] max-w-none overflow-auto rounded-3xl bg-white p-6 text-ink shadow-xl backdrop:bg-ink/65 sm:p-8'
    >
      <button
        type='button'
        disabled={busy}
        onClick={onClose}
        aria-label='Close account panel'
        className='absolute top-4 right-4 grid size-10 cursor-pointer place-items-center rounded-full text-2xl hover:bg-mist'
      >
        <span aria-hidden='true'>×</span>
      </button>
      <form
        className='space-y-4'
        onSubmit={submit}
        aria-busy={busy}
        aria-labelledby='auth-title'
      >
        <h2
          className='pr-8 text-3xl font-bold tracking-tight wrap-anywhere outline-none'
          ref={heading}
          id='auth-title'
          tabIndex={-1}
        >
          {session
            ? "Welcome, " + session.user.name
            : signup
              ? "Create account"
              : "Welcome back"}
        </h2>
        {session ? (
          <>
            <p className='text-sm text-ink/75' role='status'>
              Signed in as{" "}
              {session.user.role === "admin" ? "an administrator" : "a fan"}.
            </p>
            <dl className='grid grid-cols-[auto_1fr] gap-3 rounded-2xl bg-mist p-4 text-sm [&_dd]:wrap-anywhere [&_dt]:font-semibold'>
              <dt>Email</dt>
              <dd>{session.user.email}</dd>
              <dt>Account type</dt>
              <dd>{session.user.role === "admin" ? "Admin" : "Fan"}</dd>
            </dl>
          </>
        ) : (
          <>
            <p className='text-sm text-ink/75'>
              {signup
                ? "Join Krikbuzz Live as a fan."
                : "Sign in to your Krikbuzz Live account."}
            </p>
            {signup && (
              <label className='block text-sm font-semibold'>
                Display name
                <input
                  className={inputStyle}
                  name='name'
                  autoComplete='nickname'
                  placeholder='Your name'
                  maxLength={60}
                  required
                />
              </label>
            )}
            <label className='block text-sm font-semibold'>
              Email address
              <input
                className={inputStyle}
                type='email'
                name='email'
                autoComplete='email'
                placeholder='you@example.com'
                maxLength={254}
                required
              />
            </label>
            <label
              className='mb-1 block text-sm font-semibold'
              htmlFor='password'
            >
              Password
            </label>
            <div className='relative'>
              <input
                className={inputStyle + " pr-14"}
                type={visible ? "text" : "password"}
                id='password'
                name='password'
                placeholder='Enter your password'
                autoComplete={signup ? "new-password" : "current-password"}
                aria-describedby={signup ? "password-hint" : undefined}
                required
              />
              <button
                className='absolute inset-y-0 right-0 grid w-12 cursor-pointer place-items-center rounded-xl text-grass hover:text-ink'
                type='button'
                onClick={() => setVisible(!visible)}
                aria-label={visible ? "Hide password" : "Show password"}
              >
                <svg
                  aria-hidden='true'
                  width='21'
                  height='21'
                  viewBox='0 0 24 24'
                  fill='none'
                  stroke='currentColor'
                  strokeWidth='1.7'
                >
                  <path d='M2 12Q12 -3 22 12Q12 27 2 12Z' />
                  <circle cx='12' cy='12' r='3.3' />
                  {visible && <path d='M3 3L21 21' />}
                </svg>
              </button>
            </div>
            {signup && (
              <small className='block text-xs text-ink/75' id='password-hint'>
                15 to 128 characters. Spaces are welcome.
              </small>
            )}
          </>
        )}
        {error && (
          <p role='alert' className='text-sm font-medium text-red-800'>
            {error}
          </p>
        )}
        <button
          className='flex min-h-12 w-full cursor-pointer items-center justify-center gap-3 rounded-full bg-pine px-5 font-semibold text-white hover:bg-grass disabled:cursor-wait disabled:opacity-70'
          disabled={busy}
          type='submit'
        >
          {busy
            ? "Please wait…"
            : session
              ? "Sign out"
              : signup
                ? "Create account"
                : "Sign in"}
          {!busy && <span aria-hidden='true'>→</span>}
        </button>
        {!session && (
          <p className='text-center text-sm [&_button]:cursor-pointer [&_button]:font-bold [&_button]:text-grass [&_button]:underline [&_button]:underline-offset-4'>
            {signup ? "Already have an account?" : "New to Krikbuzz Live?"}{" "}
            <button
              type='button'
              disabled={busy}
              onClick={() => {
                setSignup(!signup);
                setError("");
                setVisible(false);
              }}
            >
              {signup ? "Sign in" : "Create account"}
            </button>
          </p>
        )}
      </form>
    </dialog>
  );
}
