"use client";

import { useState } from "react";

import type { Page } from "./sidebar";
import { input, secondary } from "./ui";

type Step = { title: string; text: string; page: Page; link: string; icon: React.ReactNode };

const STEPS: Step[] = [
  {
    title: "Add your team",
    text: "Roles, most hours a week and when they can work.",
    page: "team",
    link: "Go to Team",
    icon: <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20a6 6 0 0 1 12 0M16 4.5a3 3 0 0 1 0 6M18 20a6 6 0 0 0-2.5-4.9" />,
  },
  {
    title: "Add the week's shifts",
    text: "By hand, from a template or last week, or upload a photo or PDF.",
    page: "schedule",
    link: "Go to Schedule",
    icon: <path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM4 10h16M9 3v4M15 3v4" />,
  },
  {
    title: "Create the schedule",
    text: "ShiftSense fills every spot it can, within your rules. Check it, then publish.",
    page: "schedule",
    link: "Go to Schedule",
    icon: <path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8ZM19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8Z" />,
  },
  {
    title: "Handle call-outs",
    text: "Click a name on the published week. Pick the cover with the fewest changes.",
    page: "schedule",
    link: "Try a call-out",
    icon: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />,
  },
  {
    title: "Check the risk",
    text: "See who you can't afford to lose before the week starts.",
    page: "schedule",
    link: "Check call-out risk",
    icon: <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6ZM9 12l2 2 4-4" />,
  },
];

const QUESTIONS: { q: string; a: string; page: Page; link: string }[] = [
  {
    q: "How do I give someone a day off?",
    a: "Open them on the Team page and use the Days off tab. Pick the date, then off all day or different hours.",
    page: "team",
    link: "Go to Team",
  },
  {
    q: "Why is a spot open?",
    a: "No one could work it within your rules. Add hours or a role on the Team page, then Fill.",
    page: "team",
    link: "Go to Team",
  },
  {
    q: "What do my own rules do?",
    a: "Add rules like two people never on the same shift, or at most 5 days in a row. ShiftSense follows them every time.",
    page: "rules",
    link: "Go to Rules",
  },
  {
    q: "Can I undo a published week?",
    a: "Publishing never deletes anything. Update the schedule and publish again; older versions stay in History.",
    page: "history",
    link: "Go to History",
  },
  {
    q: "Does ShiftSense change a published week by itself?",
    a: "Never. Nothing goes live until you publish.",
    page: "schedule",
    link: "Go to Schedule",
  },
  {
    q: "What does the AI do with an uploaded schedule?",
    a: "It only reads your file into rows you check. ShiftSense's rules place the people.",
    page: "schedule",
    link: "Upload a schedule",
  },
  {
    q: "How do I reuse a week?",
    a: "Save any week as a template, or start the next week from last week.",
    page: "templates",
    link: "Go to Templates",
  },
  {
    q: "How do I change my password or the restaurant name?",
    a: "Under Settings: My account for your login, Restaurant for the name, country and time zone.",
    page: "account",
    link: "Go to Settings",
  },
];

const CHIP = "whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] font-semibold";

/** How ShiftSense works: five steps, common questions, and what the colours mean. */
export function HelpPage({ onPage, onDemo }: { onPage: (page: Page) => void; onDemo?: () => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(0);
  const words = query.trim().toLowerCase();
  const found = QUESTIONS.map((item, index) => ({ ...item, index })).filter(
    (item) => !words || `${item.q} ${item.a}`.toLowerCase().includes(words),
  );

  return (
    <div className="max-w-6xl space-y-6">
      <section className="flex flex-wrap items-center gap-7 rounded-xl border border-slate-200 bg-white px-7 py-6">
        <div className="flex min-w-72 flex-[1_1_340px] flex-col gap-3">
          <div>
            <h2 className="text-[22px] font-bold tracking-tight">How can we help?</h2>
            <p className="text-sm text-slate-600">
              ShiftSense fills open spots with people who can actually work them.
            </p>
          </div>
          <input
            className={`${input} max-w-md`}
            placeholder="Search help, like “day off”"
            aria-label="Search help"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {/* An open spot, then filled: what ShiftSense does, in its own colours. */}
        <div aria-hidden="true" className="flex items-center gap-3.5 rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
          <MiniCell label="Fri dinner, before" count="1/2">
            <span className={`${CHIP} bg-slate-100 font-normal`}>Hiro</span>
            <span className={`${CHIP} border-[1.5px] border-dashed border-amber-600 bg-amber-50 text-amber-800`}>Open spot</span>
          </MiniCell>
          <span className="text-xl text-slate-400">→</span>
          <MiniCell label="after one click" count="2/2">
            <span className={`${CHIP} bg-slate-100 font-normal`}>Hiro</span>
            <span className={`${CHIP} bg-emerald-50 text-emerald-700`}>+ Asha</span>
          </MiniCell>
        </div>
      </section>

      <ol className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3.5">
        {STEPS.map((step, index) => (
          <li key={step.title}>
            <button
              onClick={() => onPage(step.page)}
              className="relative flex h-full w-full flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-brand-300"
            >
              <span className="absolute top-3.5 right-4 text-xs font-bold text-slate-400">{index + 1}</span>
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {step.icon}
                </svg>
              </span>
              <span className="text-[15px] font-semibold">{step.title}</span>
              <span className="grow text-[13px] leading-relaxed text-slate-600">{step.text}</span>
              <span className="text-[13px] font-semibold text-brand-700">{step.link} →</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-start gap-6">
        <section className="min-w-0 flex-[3_1_480px] rounded-xl border border-slate-200 bg-white px-5 py-1.5">
          <h3 className="py-3 text-[15px] font-semibold">Common questions</h3>
          {found.map((item) => {
            const shown = words !== "" || open === item.index;
            return (
              <div key={item.q} className="border-t border-slate-200">
                <button
                  className="flex w-full items-center gap-3 py-3 text-left text-sm font-semibold text-slate-900"
                  aria-expanded={shown}
                  onClick={() => setOpen(open === item.index ? -1 : item.index)}
                >
                  <span className="grow">{item.q}</span>
                  <span className="w-4 text-center text-lg text-slate-500">{shown ? "−" : "+"}</span>
                </button>
                {shown && (
                  <div className="flex flex-col items-start gap-2 pb-3.5 text-sm leading-relaxed text-slate-600">
                    <span>{item.a}</span>
                    <button className="font-semibold text-brand-700 hover:underline" onClick={() => onPage(item.page)}>
                      {item.link} →
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {found.length === 0 && (
            <p className="border-t border-slate-200 py-3.5 text-sm text-slate-500">
              Nothing matches “{query}”. Try “hours”, “rule” or “upload”.
            </p>
          )}
        </section>

        <div className="flex min-w-0 flex-[2_1_300px] flex-col gap-6">
          <section className="rounded-xl border border-slate-200 bg-white px-5 py-4">
            <h3 className="mb-3 text-[15px] font-semibold">What the colours on the schedule mean</h3>
            <ul className="grid gap-3 text-[13px] text-slate-600">
              <li className="flex items-center gap-2">
                <span className={`${CHIP} border-[1.5px] border-dashed border-amber-600 bg-amber-50 text-amber-800`}>Open spot</span>
                needs someone
              </li>
              <li className="flex items-center gap-2">
                <span className={`${CHIP} bg-red-50 text-red-700 line-through`}>Nimmi</span>
                called out or removed
              </li>
              <li className="flex items-center gap-2">
                <span className={`${CHIP} bg-emerald-50 text-emerald-700`}>+ Asha</span>
                added in this change
              </li>
              <li className="flex items-center gap-2">
                <span className="h-4 w-6 rounded border-2 border-blue-500 bg-blue-50" />
                the shift you asked to see
              </li>
            </ul>
          </section>
          {onDemo && (
            <section className="rounded-xl border border-slate-200 bg-white px-5 py-4">
              <h3 className="text-[15px] font-semibold">Want to look around first?</h3>
              <p className="mt-1 mb-3 text-[13px] text-slate-600">
                Open the demo restaurant: 25 people and a full week. Nothing there touches your data.
              </p>
              <button className={secondary} onClick={onDemo}>
                Open the demo
              </button>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function MiniCell({ label, count, children }: { label: string; count: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="flex min-w-32 flex-col gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
        <span className="flex justify-between text-[11px] font-semibold tracking-wide text-slate-500">
          COOK <span>{count}</span>
        </span>
        {children}
      </div>
      <span className="text-xs text-slate-500">{label}</span>
    </div>
  );
}
