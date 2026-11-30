"use client";

import { useEffect, useState } from "react";

import { api, ApiError, type Rules } from "@/lib/api";

import { OwnRules } from "./own-rules";
import { card, Message, PageHeading, primary, secondary } from "./ui";

/** Everything ShiftSense never breaks: the built-in checks, the restaurant-wide
 *  rules, and the manager's own rules. */
export function RulesPage({
  restaurantId,
  onShow,
  onTeam,
  onSchedule,
}: {
  restaurantId: number;
  onShow: (weekStart: string, shiftId: number) => void;
  onTeam: (hint: string) => void;
  onSchedule: () => void;
}) {
  const [saved, setSaved] = useState<Rules | null>(null);
  const [rules, setRules] = useState<Rules | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .rules(restaurantId)
      .then((found) => {
        if (cancelled) return;
        setSaved(found);
        setRules(found);
      })
      .catch((e: ApiError) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  if (!rules || !saved) {
    return (
      <>
        <PageHeading title="Rules" />
        {error ? <Message error={error} /> : <p className="text-sm text-slate-500">Loading…</p>}
      </>
    );
  }

  const changed = JSON.stringify(rules) !== JSON.stringify(saved);
  const set = (change: Partial<Rules>) => {
    setRules({ ...rules, ...change });
    setOk(null);
    setError(null);
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const next = await api.saveRules(restaurantId, rules!);
      setSaved(next);
      setRules(next);
      setOk("Rules saved. They apply the next time you build, repair or fill a week.");
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl">
      <PageHeading
        title="Rules"
        text="ShiftSense never breaks these when it builds a week, covers a call-out, fills an empty seat or places people from an upload."
      />

      <AlwaysOn onTeam={onTeam} onSchedule={onSchedule} />

      <h3 className="mb-2 mt-6 font-medium text-slate-900">Restaurant-wide</h3>
      <div className={`${card} divide-y divide-slate-100`}>
        <Rule
          title="Rest between shifts"
          text="The shortest gap between the end of one shift and the start of the next, for the same person."
          on={rules.rest_enabled}
          onToggle={(on) => set({ rest_enabled: on, rest_hours: on && !rules.rest_hours ? 10 : rules.rest_hours })}
        >
          <Hours
            label="At least"
            value={rules.rest_hours}
            step={1}
            max={24}
            disabled={!rules.rest_enabled}
            onChange={(hours) => set({ rest_hours: hours })}
          />
        </Rule>

        <Rule
          title="Split shifts"
          text="Let someone work two shifts in one day with a break between, like lunch and dinner."
          on={rules.split_shifts}
          onToggle={(on) => set({ split_shifts: on })}
        >
          <Hours
            label="Break of at least"
            value={rules.split_break_hours}
            step={0.5}
            max={16}
            disabled={!rules.split_shifts}
            onChange={(hours) => set({ split_break_hours: hours })}
          />
          <Hours
            label="Whole day at most"
            value={rules.split_span_hours}
            step={0.5}
            max={16}
            disabled={!rules.split_shifts}
            onChange={(hours) => set({ split_span_hours: hours })}
          />
        </Rule>

        <Rule
          title="Share hours fairly"
          text="Among equally good weeks, prefer the one where hours are spread most evenly."
          on={rules.fair_hours}
          onToggle={(on) => set({ fair_hours: on })}
        />

        <Rule
          title="Allow empty seats"
          text="When nobody can work a seat within the rules, leave it empty and say so, instead of finding no schedule at all. You confirm empty seats before publishing."
          on={rules.allow_empty_seats}
          onToggle={(on) => set({ allow_empty_seats: on })}
        />

        <div className="flex flex-wrap items-start gap-4 py-4 last:pb-0">
          <div className="min-w-0 grow basis-72">
            <p className="font-medium text-slate-900">Default weekly hours for new people</p>
            <p className="mt-0.5 text-sm text-slate-600">
              Used when you add someone on the Team page or they come from an uploaded schedule.
              Change anyone&apos;s own hours on the Team page.
            </p>
          </div>
          <Hours
            label=""
            value={rules.default_max_hours}
            step={1}
            max={168}
            disabled={false}
            onChange={(hours) => set({ default_max_hours: hours })}
          />
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <button className={primary} onClick={save} disabled={!changed || saving}>
          {saving ? "Saving…" : "Save restaurant-wide rules"}
        </button>
        {changed && (
          <button className={secondary} onClick={() => setRules(saved)} disabled={saving}>
            Undo changes
          </button>
        )}
      </div>
      <Message error={error} ok={ok} />

      <OwnRules restaurantId={restaurantId} onShow={onShow} />
    </div>
  );
}

/** The checks that are always on, folded away to one line until asked for. */
function AlwaysOn({ onTeam, onSchedule }: { onTeam: (hint: string) => void; onSchedule: () => void }) {
  const [open, setOpen] = useState(false);
  const link = "whitespace-nowrap text-xs text-sky-800 hover:underline";
  const rows: [string, React.ReactNode][] = [
    [
      "Only in a role the person has",
      <button key="r" className={link} onClick={() => onTeam("Pick a person to change their roles.")}>
        Set on Team →
      </button>,
    ],
    [
      "Only when they're available",
      <button
        key="a"
        className={link}
        onClick={() => onTeam("Pick a person to set when they can work and their days off.")}
      >
        Set on Team →
      </button>,
    ],
    [
      "Never over their weekly hours",
      <button
        key="h"
        className={link}
        onClick={() =>
          onTeam("Pick a person to change their weekly hours. The list shows everyone's at a glance.")
        }
      >
        Set on Team →
      </button>,
    ],
    ["Never on two shifts at the same time", <span key="x" className="text-xs text-slate-500">Automatic</span>],
    [
      "Each shift gets the people it needs",
      <button key="s" className={link} onClick={onSchedule}>
        Set on each shift →
      </button>,
    ],
  ];
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <button
        className="flex w-full items-center gap-2 px-5 py-3 text-left"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className={`text-slate-500 transition-transform ${open ? "rotate-90" : ""}`}>›</span>
        <span className="font-medium text-slate-900">How ShiftSense decides who can work</span>
        <span className="text-sm text-slate-500">· 5 checks that are always on</span>
      </button>
      {open && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100 px-5">
          {rows.map(([text, action]) => (
            <li key={text} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="grow text-slate-800">{text}</span>
              {action}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Rule({
  title,
  text,
  on,
  onToggle,
  children,
}: {
  title: string;
  text: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-4 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 grow basis-72">
        <p className="font-medium text-slate-900">{title}</p>
        <p className="mt-0.5 text-sm text-slate-600">{text}</p>
        {children && <div className="mt-3 flex flex-wrap gap-4">{children}</div>}
      </div>
      <Toggle on={on} label={title} onChange={onToggle} />
    </div>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative mt-1 h-6 w-11 flex-none rounded-full transition-colors ${
        on ? "bg-slate-900" : "bg-slate-300"
      }`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
          on ? "left-[22px]" : "left-0.5"
        }`}
      />
    </button>
  );
}

function Hours({
  label,
  value,
  step,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  max: number;
  disabled: boolean;
  onChange: (hours: number) => void;
}) {
  return (
    <label
      className={`flex items-center gap-2 whitespace-nowrap text-sm ${
        disabled ? "text-slate-400" : "text-slate-700"
      }`}
    >
      {label}
      <input
        type="number"
        className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1.5 disabled:bg-slate-50"
        min={0}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      hours
    </label>
  );
}
