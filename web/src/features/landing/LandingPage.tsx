import type { User } from "../../../../shared/contract.ts";
import { ConnectionStatus } from "../../components/ConnectionStatus.tsx";
import type { AccountView } from "../auth/session.ts";

type LandingProps = {
  user?: User;
  children: React.ReactNode;
  onAccount: (view: AccountView) => void;
};

const features = [
  {
    title: "Follow every ball",
    description:
      "See runs, wickets and the run rate change with each delivery, even without an account.",
    icon: "M4 5h16v14H4z M8 5V3m8 2V3 M4 9h16 M8 15v-2m4 2v-3m4 3v-1",
  },
  {
    title: "Predict the over",
    description:
      "Pick a run range before the first ball of an over and earn points on the leaderboard.",
    icon: "M19 10a8 8 0 1 1-5-5 M15 12a3 3 0 1 1-3-3 M12 12l7-7 M16 8V5l3-3v3h3l-3 3z",
  },
  {
    title: "Ask the match",
    description:
      "Ask who’s leading the scoring or how many runs are needed. Get answers from the match record.",
    icon: "M13 4H7a4 4 0 0 0-4 4v12l4-3h9a4 4 0 0 0 4-4v-2 M7 9h4m-4 4h7 M18 2l1.1 3L22 6l-2.9 1L18 10l-1.1-3L14 6l2.9-1z",
  },
];

function Arrow({ down = false }: { down?: boolean }) {
  return (
    <svg
      aria-hidden='true'
      viewBox='0 0 20 20'
      width='19'
      height='19'
      fill='none'
      className={down ? "rotate-90" : ""}
    >
      <path
        d='M3 10h14m-6-6 6 6-6 6'
        stroke='currentColor'
        strokeWidth='1.8'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  );
}

function Brand() {
  return (
    <a
      href='#intro'
      aria-label='Krikbuzz Live introduction'
      className='flex items-center gap-1.5 text-base min-[366px]:text-xl font-black tracking-[-0.045em] whitespace-nowrap italic sm:text-2xl'
    >
      <svg
        aria-hidden='true'
        viewBox='0 0 40 40'
        className='size-6 min-[366px]:size-8 shrink-0 text-grass sm:size-10'
        fill='none'
      >
        <circle cx='20' cy='20' r='19' fill='currentColor' />
        <path
          d='M3 27Q25 30 27 3M12 37Q37 31 35 11'
          stroke='var(--color-lime)'
          strokeWidth='2.6'
        />
        <path
          d='M7 33Q33 31 31 5'
          stroke='white'
          strokeWidth='1.8'
          strokeDasharray='2 3'
        />
      </svg>
      <span>
        Krikbuzz <span className='text-grass'>Live</span>
      </span>
    </a>
  );
}

export function LandingPage({ user, onAccount, children }: LandingProps) {
  return (
    <>
      <header className='bg-white'>
        <nav
          aria-label='Main'
          className='mx-auto flex min-h-18 max-w-7xl flex-wrap items-center justify-between gap-2 px-3.5 py-3 min-[390px]:px-5 sm:px-9 lg:min-h-21 lg:px-14'
        >
          <Brand />
          <div className='flex flex-wrap items-center justify-between gap-2 min-[390px]:gap-3 sm:gap-6'>
            <ConnectionStatus />
            <span
              aria-hidden='true'
              className='hidden h-5 w-px bg-ink/15 sm:block'
            />
            <button
              type='button'
              onClick={(event) => {
                event.currentTarget.focus();
                onAccount("login");
              }}
              className='flex min-h-10 max-w-52 cursor-pointer items-center gap-2 rounded-full bg-pine px-3.5 text-sm font-semibold text-white hover:bg-grass sm:min-h-11 sm:px-6'
            >
              {user ? (
                <span className='truncate'>
                  {user.name} · {user.role === "admin" ? "Admin" : "Fan"}
                </span>
              ) : (
                "Sign in"
              )}
            </button>
          </div>
        </nav>
      </header>
      <main>
        {children}
        <section
          id='intro'
          tabIndex={-1}
          aria-labelledby='intro-title'
          className='overflow-hidden bg-pine text-white'
        >
          <div className='relative mx-auto max-w-7xl'>
            <div className='relative z-10 px-5 pt-10 sm:px-9 sm:pt-14 md:w-[55%] md:py-14 lg:px-14 lg:py-20'>
              <p className='flex items-center gap-3 text-xs font-bold tracking-[0.17em] text-lime uppercase'>
                <span aria-hidden='true' className='flex -skew-x-[25deg] gap-1'>
                  <span className='h-3.5 w-1 bg-lime/40' />
                  <span className='h-3.5 w-1 bg-lime/70' />
                  <span className='h-3.5 w-1 bg-lime' />
                </span>
                Cricket match centre
              </p>
              <h1
                id='intro-title'
                className='mt-5 text-[clamp(3.2rem,13vw,5.5rem)] leading-[0.99] font-black tracking-[-0.028em] italic md:text-[clamp(3.35rem,7.4vw,6.25rem)]'
              >
                Every ball.
                <br />
                <span className='text-lime'>Every run.</span>
              </h1>
              <p className='mt-5 max-w-[26rem] text-base leading-relaxed text-emerald-50/85 lg:text-lg'>
                Follow the score, predict the next over and ask questions about
                the match, all in one place.
              </p>
              <div className='mt-7 flex flex-wrap items-center gap-x-3 gap-y-3 min-[365px]:gap-x-5 lg:gap-x-7'>
                <button
                  type='button'
                  onClick={(event) => {
                    event.currentTarget.focus();
                    onAccount(user ? "login" : "signup");
                  }}
                  className='inline-flex min-h-12 cursor-pointer items-center gap-1.5 min-[365px]:gap-3 rounded-full bg-lime px-3 min-[365px]:px-5 text-sm font-bold text-pine hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white lg:min-h-13 lg:px-7 lg:text-base'
                >
                  {user ? "My account" : "Create account"}
                  <Arrow />
                </button>
                <a
                  href='#how-it-works'
                  className='inline-flex min-h-11 items-center gap-1 min-[365px]:gap-2 text-sm font-semibold hover:text-lime lg:text-base'
                >
                  How it works <Arrow down />
                </a>
              </div>
            </div>
            <img
              src='/crease.svg'
              alt=''
              width='800'
              height='580'
              fetchPriority='high'
              className='pointer-events-none ml-auto block w-full max-w-[38rem] select-none md:absolute md:bottom-0 md:left-[40%] md:h-full md:w-[62%] md:max-w-none md:object-contain md:object-bottom md:mask-[linear-gradient(to_right,transparent_16%,black_34%,black_88%,transparent)] lg:mask-[linear-gradient(to_right,transparent_7%,black_28%,black_89%,transparent_98%)]'
            />
          </div>
        </section>
        <section
          id='how-it-works'
          tabIndex={-1}
          aria-labelledby='guide-title'
          className='mx-auto max-w-7xl px-5 py-10 sm:px-9 lg:px-14 lg:py-14'
        >
          <div className='flex flex-wrap items-center gap-4'>
            <h2
              id='guide-title'
              className='text-2xl min-[365px]:text-3xl font-bold tracking-[-0.035em] sm:text-4xl'
            >
              How it works
            </h2>
            <span className='rounded-full border border-grass/20 px-3 py-1 text-xs font-semibold text-grass'>
              Ask coming soon
            </span>
          </div>
          <ul className='mt-7 grid gap-4 md:grid-cols-3 lg:gap-6'>
            {features.map(({ title, description, icon }) => (
              <li
                key={title}
                className='rounded-2xl border border-ink/10 bg-white p-6 lg:p-7'
              >
                <svg
                  aria-hidden='true'
                  className='mb-5 size-12 rounded-xl bg-[#e8f5da] p-2.5 text-grass'
                  viewBox='0 0 24 24'
                  stroke='currentColor'
                  strokeWidth='1.7'
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  fill='none'
                >
                  <path d={icon} />
                </svg>
                <h3 className='text-xl font-bold tracking-tight'>{title}</h3>
                <p className='mt-2 text-[0.95rem] leading-relaxed text-ink/75'>
                  {description}
                </p>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
