"use client";

/* eslint-disable @next/next/no-img-element -- static pictures from /public; next/image adds nothing here */

import { ShiftSenseMark } from "./sidebar";

const GITHUB = "https://github.com/fernandochristen2004-sys/ShiftSense";

// The landing page's own palette: the logo's orange for actions, greens from the café photo.
const ORANGE = "bg-[#F26A2E] hover:bg-[#FF7A3D] text-[#14201A]";

const STEPS = [
  ["Click who called out", "Pick their name on the week. Off for the shift, or the rest of the day."],
  [
    "Compare the best options",
    "Up to three people, ranked, with their hours after covering, what changes and a number to call.",
  ],
  ["Approve and publish", "The new version goes live. The old one stays in History if you change your mind."],
];

const FEATURES = [
  {
    title: "See the risk before it happens",
    text: "ShiftSense simulates a call-out for every shift in the week and marks the people nobody could replace, so you can plan ahead instead of scrambling.",
    src: "/landing/call-out-risk.webp",
    alt: "Call-out risk with names that can't be replaced marked in red",
  },
  {
    title: "Every change kept, every change reversible",
    text: "Each update is a new version. Open any old one, see what's different, and make it live again in one click.",
    src: "/landing/history.webp",
    alt: "An old version shown next to the live schedule",
  },
  {
    title: "A fair week that follows your rules",
    text: "Roles, availability, max hours and rest are always respected, and hours are shared fairly. Lock someone on a shift or keep them off it, and the week is built around it.",
    src: "/landing/schedule.webp",
    alt: "The week's schedule by shift and role",
  },
];

/** The front door for visitors: what ShiftSense does, and the way in. */
export function Landing({
  onDemo,
  onLogIn,
  onSignUp,
  starting,
}: {
  onDemo: () => void;
  onLogIn: () => void;
  onSignUp: () => void;
  starting: boolean; // the demo is being made (the free server may be waking up)
}) {
  const demoButton = (label: string, size: "small" | "big") => (
    <button
      className={`inline-flex items-center gap-2.5 font-bold disabled:cursor-wait disabled:opacity-70 ${ORANGE} ${
        size === "big" ? "rounded-xl px-6 py-3.5 text-[17px]" : "rounded-[10px] px-3.5 py-2.5 text-[14px] sm:px-4 sm:text-[15px]"
      }`}
      onClick={onDemo}
      disabled={starting}
    >
      {starting ? "Starting the demo…" : label}
      {size === "big" && !starting && <Arrow />}
    </button>
  );

  return (
    <div className="min-h-screen bg-white text-[#14201A]">
      <header className="border-b border-[#EEF0EC] bg-white">
        <nav aria-label="Main" className="mx-auto flex max-w-[1200px] items-center gap-2 px-4 py-3.5 sm:gap-4 sm:px-6 sm:py-4">
          <a href="#top" className="flex shrink-0 items-center gap-2 text-[17px] text-[#14201A] sm:gap-2.5 sm:text-[18px]">
            <ShiftSenseMark size={30} />
            <span>
              <b>Shift</b>Sense
            </span>
          </a>
          <div className="hidden flex-1 justify-center gap-7 text-[15px] font-medium md:flex">
            <a className="text-[#3D4A43] hover:text-[#14201A]" href="#how">
              How it works
            </a>
            <a className="text-[#3D4A43] hover:text-[#14201A]" href="#features">
              Features
            </a>
            <a className="text-[#3D4A43] hover:text-[#14201A]" href={GITHUB} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5 md:ml-0">
            <button className="px-2 py-2.5 text-[14px] font-semibold sm:px-3 sm:text-[15px] hover:underline" onClick={onLogIn}>
              Log in
            </button>
            {demoButton("Try the demo", "small")}
          </div>
        </nav>
      </header>

      <main>
        <section id="top" className="bg-[#FBF8F3]">
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-12 px-6 pt-14 pb-20 lg:gap-16 lg:pt-[72px] lg:pb-[88px]">
            <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-[22px]">
              <span className="self-start rounded-full bg-[#E6F0E9] px-3.5 py-1.5 text-[13px] font-semibold text-[#1F4D3A]">
                For cafés and restaurants with 10–40 staff
              </span>
              <h1 className="text-[40px] leading-[1.05] font-extrabold tracking-[-0.04em] sm:text-[52px] lg:text-[58px] lg:leading-[1.03]">
                Someone called in sick? Find the right cover in seconds.
              </h1>
              <p className="max-w-[500px] text-[18px] leading-relaxed text-[#4A5650] sm:text-[19px]">
                ShiftSense ranks who can replace them, shows what changes for each choice, and keeps the
                rest of the week as it was.
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-5">
                {demoButton("Try the demo", "big")}
                <a href="#how" className="text-[16px] font-semibold text-[#1F4D3A] hover:underline">
                  See how it works
                </a>
              </div>
              <p className="text-[14px] text-[#6A756F]">
                {starting
                  ? "The free server can take up to a minute to wake up."
                  : "No account needed. You get your own sample café with 25 staff."}
              </p>
            </div>

            <div className="relative min-w-0 flex-[1.25_1_560px] pb-[60px] pl-6 sm:pb-[70px] sm:pl-10">
              <div className="overflow-hidden rounded-[20px] border border-[#E7E3DC] bg-white shadow-[0_30px_60px_-24px_rgba(20,32,26,0.32)]">
                <div className="flex items-center gap-1.5 border-b border-[#E7E3DC] bg-[#F6F4F0] px-3.5 py-2.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E2DED7]" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E2DED7]" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E2DED7]" />
                  <span className="ml-2.5 text-xs text-[#7A847E]">shift-sense.vercel.app</span>
                </div>
                <img
                  src="/landing/app.webp"
                  alt="ShiftSense ranking three people who can cover a call-out, with the week's schedule below"
                  width={1800}
                  height={1125}
                  className="block h-auto w-full"
                />
              </div>
              <img
                src="/landing/cafe.webp"
                alt="Lattes on a café table between potted plants"
                width={600}
                height={900}
                className="absolute bottom-0 left-0 h-[130px] w-[100px] rounded-[18px] border-[5px] border-[#FBF8F3] object-cover shadow-[0_18px_36px_-14px_rgba(20,32,26,0.35)] sm:h-[170px] sm:w-[130px]"
              />
            </div>
          </div>
        </section>

        <section id="how" aria-labelledby="how-title" className="bg-white">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-12 px-6 py-20 lg:py-24">
            <div className="flex flex-col items-center gap-3 text-center">
              <p className="text-[13px] font-bold tracking-[0.1em] text-[#3E7C5A] uppercase">How it works</p>
              <h2
                id="how-title"
                className="max-w-[680px] text-[30px] leading-[1.1] font-extrabold tracking-[-0.03em] sm:text-[40px]"
              >
                From sick call to a new schedule in three clicks
              </h2>
            </div>
            <ol className="grid gap-8 md:grid-cols-3">
              {STEPS.map(([title, text], index) => (
                <li key={title} className="flex flex-col gap-2">
                  <span className="text-[14px] font-bold text-[#3E7C5A]">0{index + 1}</span>
                  <h3 className="text-[19px] font-bold">{title}</h3>
                  <p className="text-[15px] leading-relaxed text-[#55615B]">{text}</p>
                </li>
              ))}
            </ol>
            <div className="rounded-3xl bg-[#EEF5F0] p-3 sm:p-6">
              <video
                className="block w-full rounded-[14px] shadow-[0_20px_40px_-20px_rgba(20,32,26,0.35)]"
                src="/demo.mp4"
                poster="/demo-poster.jpg"
                autoPlay
                muted
                loop
                playsInline
                aria-label="Recording: a call-out, three ranked cover options, and the chosen person published"
              />
            </div>
          </div>
        </section>

        <section id="features" aria-labelledby="features-title" className="bg-[#FBF8F3]">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-14 px-6 py-20 lg:gap-[72px] lg:py-24">
            <div className="flex max-w-[620px] flex-col gap-3">
              <p className="text-[13px] font-bold tracking-[0.1em] text-[#3E7C5A] uppercase">Features</p>
              <h2
                id="features-title"
                className="text-[30px] leading-[1.1] font-extrabold tracking-[-0.03em] sm:text-[40px]"
              >
                Built around the whole week, not just the sick call
              </h2>
            </div>
            {FEATURES.map((feature, index) => (
              <div
                key={feature.title}
                className={`flex flex-col gap-6 lg:items-center lg:gap-12 ${index % 2 ? "lg:flex-row-reverse" : "lg:flex-row"}`}
              >
                <div className="flex min-w-0 flex-col gap-2.5 lg:flex-[1_1_340px]">
                  <h3 className="text-[24px] font-extrabold tracking-[-0.02em] sm:text-[26px]">{feature.title}</h3>
                  <p className="text-[16px] leading-[1.65] text-[#55615B]">{feature.text}</p>
                </div>
                <img
                  src={feature.src}
                  alt={feature.alt}
                  loading="lazy"
                  className="h-[280px] w-full min-w-0 rounded-[18px] sm:h-[340px] lg:flex-[1_1_520px] border border-[#E7E3DC] object-cover object-[left_top] shadow-[0_20px_40px_-24px_rgba(20,32,26,0.3)]"
                />
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="cta-title" className="bg-white">
          <div className="mx-auto max-w-[1200px] px-6 py-20">
            <div className="flex flex-wrap overflow-hidden rounded-[28px] bg-[#1F4D3A]">
              <div className="flex min-w-0 flex-[1_1_440px] flex-col justify-center gap-[18px] px-8 py-12 sm:px-12 sm:py-14">
                <h2
                  id="cta-title"
                  className="text-[30px] leading-[1.1] font-extrabold tracking-[-0.03em] text-white sm:text-[38px]"
                >
                  Try it on a sample café
                </h2>
                <p className="max-w-[440px] text-[17px] leading-relaxed text-[#D3E4D8]">
                  25 staff and a full week, ready to go. Call someone out and watch ShiftSense find cover.
                </p>
                <div className="flex flex-wrap items-center gap-5">
                  {demoButton("Try the demo, no account needed", "big")}
                  <button className="text-[15px] font-semibold text-white hover:underline" onClick={onSignUp}>
                    Create an account
                  </button>
                </div>
              </div>
              <img
                src="/landing/espresso.webp"
                alt="An espresso on a wooden café table"
                loading="lazy"
                width={600}
                height={400}
                className="min-h-[260px] w-full min-w-0 flex-[1_1_360px] object-cover"
              />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#EEF0EC] bg-white">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-5 gap-y-2 px-6 py-7 text-[14px] text-[#6A756F]">
          <span className="flex items-center gap-2 text-[#14201A]">
            <ShiftSenseMark size={22} />
            <span>
              <b>Shift</b>Sense
            </span>
          </span>
          <span>Built by Christen Fernando</span>
          <span className="grow" />
          <a className="font-semibold text-[#1F4D3A] hover:underline" href={GITHUB} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <button className="font-semibold text-[#1F4D3A] hover:underline" onClick={onLogIn}>
            Log in
          </button>
        </div>
      </footer>
    </div>
  );
}

function Arrow() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}
