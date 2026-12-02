"use client";

import { useState } from "react";

import { field } from "./ui";

/** Countries for the Restaurant tab and the phone code picker. */
export const COUNTRIES: { code: string; name: string; dial: string; flag: string }[] = [
  { code: "LK", name: "Sri Lanka", dial: "+94", flag: "🇱🇰" },
  { code: "IN", name: "India", dial: "+91", flag: "🇮🇳" },
  { code: "MV", name: "Maldives", dial: "+960", flag: "🇲🇻" },
  { code: "AE", name: "United Arab Emirates", dial: "+971", flag: "🇦🇪" },
  { code: "QA", name: "Qatar", dial: "+974", flag: "🇶🇦" },
  { code: "SA", name: "Saudi Arabia", dial: "+966", flag: "🇸🇦" },
  { code: "SG", name: "Singapore", dial: "+65", flag: "🇸🇬" },
  { code: "MY", name: "Malaysia", dial: "+60", flag: "🇲🇾" },
  { code: "AU", name: "Australia", dial: "+61", flag: "🇦🇺" },
  { code: "NZ", name: "New Zealand", dial: "+64", flag: "🇳🇿" },
  { code: "GB", name: "United Kingdom", dial: "+44", flag: "🇬🇧" },
  { code: "IE", name: "Ireland", dial: "+353", flag: "🇮🇪" },
  { code: "DE", name: "Germany", dial: "+49", flag: "🇩🇪" },
  { code: "FR", name: "France", dial: "+33", flag: "🇫🇷" },
  { code: "IT", name: "Italy", dial: "+39", flag: "🇮🇹" },
  { code: "ES", name: "Spain", dial: "+34", flag: "🇪🇸" },
  { code: "NL", name: "Netherlands", dial: "+31", flag: "🇳🇱" },
  { code: "US", name: "United States", dial: "+1", flag: "🇺🇸" },
  { code: "CA", name: "Canada", dial: "+1", flag: "🇨🇦" },
  { code: "JP", name: "Japan", dial: "+81", flag: "🇯🇵" },
];

const DIALS = [...new Set(COUNTRIES.map((c) => c.dial))].sort((a, b) => b.length - a.length);

/** "+94 77 123 4567" → ["+94", "77 123 4567"]. No known code: Sri Lanka's. */
export function splitPhone(value: string): [string, string] {
  const text = value.trim();
  const dial = DIALS.find((d) => text.startsWith(d));
  return dial ? [dial, text.slice(dial.length).trim()] : ["+94", text.replace(/^\+/, "")];
}

/** A country code and a number, stored together as "+94 77 123 4567" ("" when empty). */
export function PhoneInput({
  value,
  onChange,
  autoComplete,
}: {
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
}) {
  // Kept here as typed; the parent gets the joined value.
  const [dial, setDial] = useState(() => splitPhone(value)[0]);
  const [number, setNumber] = useState(() => splitPhone(value)[1]);

  function update(nextDial: string, nextNumber: string) {
    setDial(nextDial);
    setNumber(nextNumber);
    onChange(nextNumber.trim() ? `${nextDial} ${nextNumber.trim()}` : "");
  }

  return (
    <span className="flex min-w-0 overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-100">
      <select
        aria-label="Country code"
        className="flex-none border-0 border-r border-slate-300 bg-slate-50 py-2 pl-2.5 pr-1 text-sm text-slate-700 focus:outline-none"
        value={dial}
        onChange={(e) => update(e.target.value, number)}
      >
        {COUNTRIES.filter((c, i, all) => all.findIndex((o) => o.dial === c.dial) === i).map((c) => (
          <option key={c.code} value={c.dial}>
            {c.flag} {c.dial}
          </option>
        ))}
      </select>
      <input
        className={`${field} min-w-0 grow rounded-none border-0 focus:ring-0`}
        type="tel"
        inputMode="tel"
        autoComplete={autoComplete}
        placeholder="77 123 4567"
        value={number}
        onChange={(e) => update(dial, e.target.value)}
      />
    </span>
  );
}
