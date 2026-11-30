"use client";

import { useEffect, useState } from "react";

import {
  api,
  ApiError,
  type Clash,
  type CustomRule,
  type CustomRuleIn,
  type Employee,
  type RuleKind,
} from "@/lib/api";

import { card, danger, Message, primary, secondary } from "./ui";

const KINDS: { kind: RuleKind; title: string; icon: string }[] = [
  { kind: "never_together", title: "Never together", icon: "⇹" },
  { kind: "max_shifts", title: "Limit a kind of shift", icon: "☾" },
  { kind: "max_consecutive_days", title: "Days in a row", icon: "⟳" },
  { kind: "max_days_per_week", title: "Days per week", icon: "▦" },
];

const START: Record<RuleKind, Partial<CustomRuleIn>> = {
  never_together: { limit: null, label: null },
  max_shifts: { limit: 2, other_employee_id: null },
  max_consecutive_days: { limit: 5, other_employee_id: null, label: null },
  max_days_per_week: { limit: 5, other_employee_id: null, label: null },
};

/** The manager's own rules: list, switch on and off, add, change and delete. */
export function OwnRules({
  restaurantId,
  onShow,
}: {
  restaurantId: number;
  onShow: (weekStart: string, shiftId: number) => void;
}) {
  const [rules, setRules] = useState<CustomRule[] | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [staff, setStaff] = useState<Employee[]>([]);
  const [editing, setEditing] = useState<{ id: number | null; rule: CustomRuleIn } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [saved, setSaved] = useState<{ text: string; clashes: Clash[] } | null>(null);
  const [reloads, setReloads] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.customRules(restaurantId), api.employees(restaurantId)])
      .then(([found, people]) => {
        if (cancelled) return;
        setRules(found.rules);
        setLabels(found.labels);
        setStaff(people.filter((p) => p.status === "active"));
      })
      .catch((e: ApiError) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [restaurantId, reloads]);

  async function save(id: number | null, rule: CustomRuleIn, quiet = false) {
    setError(null);
    try {
      const result = id
        ? await api.changeCustomRule(restaurantId, id, rule)
        : await api.addCustomRule(restaurantId, rule);
      setEditing(null);
      setSaved(quiet && result.clashes.length === 0 ? null : { text: result.rule.text, clashes: result.clashes });
      setReloads((n) => n + 1);
    } catch (e) {
      setError((e as ApiError).message);
    }
  }

  async function remove(rule: CustomRule) {
    setError(null);
    try {
      await api.deleteCustomRule(restaurantId, rule.id);
      setDeleting(null);
      setSaved(null);
      setReloads((n) => n + 1);
    } catch (e) {
      setError((e as ApiError).message);
    }
  }

  function startNew() {
    setSaved(null);
    setDeleting(null);
    setEditing({
      id: null,
      rule: {
        kind: "never_together",
        employee_id: staff[0]?.id ?? null,
        other_employee_id: staff[1]?.id ?? null,
        label: labels[0] ?? null,
        limit: null,
        enabled: true,
      },
    });
  }

  return (
    <section className="mt-6">
      <h3 className="mb-0.5 font-medium text-slate-900">Your own rules</h3>
      <p className="mb-2 text-sm text-slate-600">
        ShiftSense never breaks these. Switch one off to pause it.
      </p>

      <div className={`${card} py-2`}>
        {rules === null && !error && <p className="py-2 text-sm text-slate-500">Loading…</p>}
        {rules?.length === 0 && !editing && (
          <p className="py-3 text-sm text-slate-600">
            No rules yet. Add one, like &quot;never put two people on the same shift&quot; or
            &quot;at most 5 days in a row&quot;.
          </p>
        )}

        {rules && rules.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {rules.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="w-5 text-center text-slate-500" aria-hidden="true">
                  {KINDS.find((k) => k.kind === rule.kind)?.icon}
                </span>
                <div className={`min-w-0 grow ${rule.paused_because || !rule.enabled ? "text-slate-400" : "text-slate-900"}`}>
                  <p className="text-sm">{rule.text}</p>
                  {rule.paused_because && (
                    <p className="text-xs text-slate-500">
                      {rule.paused_because}, so this rule does nothing. Delete it, or keep it in case
                      they come back.
                    </p>
                  )}
                  {!rule.paused_because && !rule.enabled && (
                    <p className="text-xs text-slate-500">Paused</p>
                  )}
                </div>

                {deleting === rule.id ? (
                  <span className="flex items-center gap-2 text-sm">
                    Delete this rule?
                    <button className={danger} onClick={() => remove(rule)}>
                      Yes, delete
                    </button>
                    <button className={secondary} onClick={() => setDeleting(null)}>
                      Keep it
                    </button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1">
                    {!rule.paused_because && (
                      <button
                        className="rounded px-2 py-1 text-sm text-slate-600 hover:bg-slate-100"
                        onClick={() => {
                          setSaved(null);
                          setEditing({ id: rule.id, rule: toInput(rule) });
                        }}
                      >
                        Edit
                      </button>
                    )}
                    <button
                      className="rounded px-2 py-1 text-sm text-red-700 hover:bg-red-50"
                      onClick={() => setDeleting(rule.id)}
                    >
                      Delete
                    </button>
                    {rule.paused_because ? (
                      <span className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                        left
                      </span>
                    ) : (
                      <Switch
                        on={rule.enabled}
                        label={rule.text}
                        onChange={(on) => save(rule.id, { ...toInput(rule), enabled: on }, !on)}
                      />
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}

        {saved && <SavedNote saved={saved} onShow={onShow} />}

        {editing ? (
          <Builder
            value={editing.rule}
            isNew={editing.id === null}
            staff={staff}
            labels={labels}
            onChange={(rule) => setEditing({ ...editing, rule })}
            onSave={() => save(editing.id, editing.rule)}
            onCancel={() => {
              setEditing(null);
              setError(null);
            }}
          />
        ) : (
          <button className={`${secondary} my-2`} onClick={startNew} disabled={staff.length === 0}>
            + Add a rule
          </button>
        )}
        <Message error={error} />
      </div>
    </section>
  );
}

function toInput(rule: CustomRule): CustomRuleIn {
  return {
    kind: rule.kind,
    employee_id: rule.employee_id,
    other_employee_id: rule.other_employee_id,
    label: rule.label,
    limit: rule.limit,
    enabled: rule.enabled,
  };
}

/** After saving: upcoming shifts that already break the rule, each with "Show". */
function SavedNote({
  saved,
  onShow,
}: {
  saved: { text: string; clashes: Clash[] };
  onShow: (weekStart: string, shiftId: number) => void;
}) {
  if (saved.clashes.length === 0) {
    return (
      <p className="my-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">
        Saved. No scheduled shifts from this week on break this rule.
      </p>
    );
  }
  const n = saved.clashes.length;
  return (
    <div className="my-2 rounded-md bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="status">
      <p>
        ⚠ Saved. <b>{n} shift{n === 1 ? "" : "s"} already break{n === 1 ? "s" : ""} this rule:</b>
      </p>
      <ul className="mt-1.5 space-y-1">
        {saved.clashes.map((clash, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <span>
              <b>{clash.shift_text}</b>
              {clash.status === "draft" ? " (draft)" : ""}: {clash.message.split(":")[0]}
            </span>
            <button
              className="rounded border border-amber-700 px-2 py-0.5 text-xs hover:bg-amber-100"
              onClick={() => onShow(clash.week_start, clash.shift_id)}
            >
              Show
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs">
        Nothing has changed yet. Fix them on the Schedule page, or they&apos;ll be fixed next time you
        create, repair or fill those weeks.
      </p>
    </div>
  );
}

/** Pick a kind of rule, then fill in the sentence's blanks. */
function Builder({
  value,
  isNew,
  staff,
  labels,
  onChange,
  onSave,
  onCancel,
}: {
  value: CustomRuleIn;
  isNew: boolean;
  staff: Employee[];
  labels: string[];
  onChange: (rule: CustomRuleIn) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const set = (change: Partial<CustomRuleIn>) => onChange({ ...value, ...change });
  const select = "rounded-md border border-slate-300 bg-white px-2 py-1";
  const number = "w-16 rounded-md border border-slate-300 bg-white px-2 py-1";

  function person(key: "employee_id" | "other_employee_id", everyone: boolean) {
    const current = value[key];
    return (
      <select
        className={select}
        aria-label={key === "employee_id" ? "Who" : "And who"}
        value={current ?? "everyone"}
        onChange={(e) => set({ [key]: e.target.value === "everyone" ? null : Number(e.target.value) })}
      >
        {everyone && <option value="everyone">Everyone</option>}
        {staff.map((p) => (
          <option key={p.id} value={p.id}>
            {p.display_name}
          </option>
        ))}
      </select>
    );
  }

  function limit(max: number) {
    return (
      <input
        type="number"
        className={number}
        aria-label="How many"
        min={0}
        max={max}
        value={value.limit ?? ""}
        onChange={(e) => set({ limit: e.target.value === "" ? null : Number(e.target.value) })}
      />
    );
  }

  return (
    <div className="my-3 border-t border-slate-100 pt-3">
      {isNew && (
        <>
          <p className="mb-1.5 text-xs text-slate-500">1. Pick a kind of rule</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {KINDS.map((k) => (
              <button
                key={k.kind}
                onClick={() =>
                  onChange({
                    ...value,
                    kind: k.kind,
                    ...START[k.kind],
                    employee_id:
                      k.kind === "never_together" ? (value.employee_id ?? staff[0]?.id ?? null) : value.employee_id,
                    other_employee_id:
                      k.kind === "never_together"
                        ? (staff.find((p) => p.id !== value.employee_id)?.id ?? null)
                        : null,
                    label: k.kind === "max_shifts" ? (labels[0] ?? "") : null,
                  })
                }
                className={`rounded-md border px-3 py-2 text-left text-sm ${
                  value.kind === k.kind
                    ? "border-sky-600 bg-sky-50 ring-1 ring-sky-600"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <span className="mr-2 text-slate-500" aria-hidden="true">
                  {k.icon}
                </span>
                {k.title}
              </button>
            ))}
          </div>
        </>
      )}

      <p className="mb-1.5 mt-3 text-xs text-slate-500">{isNew ? "2. Fill in the blanks" : "Change the rule"}</p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {value.kind === "never_together" && (
          <>
            Never put {person("employee_id", false)} and {person("other_employee_id", false)} on
            the same shift
          </>
        )}
        {value.kind === "max_shifts" && (
          <>
            {person("employee_id", true)} works at most {limit(21)}
            {labels.length > 0 ? (
              <select
                className={select}
                aria-label="Which shifts"
                value={value.label ?? ""}
                onChange={(e) => set({ label: e.target.value })}
              >
                {labels.map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            ) : (
              <input
                className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1"
                placeholder="Late"
                aria-label="Which shifts"
                value={value.label ?? ""}
                onChange={(e) => set({ label: e.target.value })}
              />
            )}
            shifts a week
          </>
        )}
        {value.kind === "max_consecutive_days" && (
          <>
            {person("employee_id", true)} works at most {limit(13)} days in a row
          </>
        )}
        {value.kind === "max_days_per_week" && (
          <>
            {person("employee_id", true)} works at most {limit(7)} days a week
          </>
        )}
      </div>
      {value.kind === "max_shifts" && (
        <p className="mt-1.5 text-xs text-slate-500">
          Counts the shifts with this label, like the ones named Late on the Schedule page.
        </p>
      )}
      {value.kind === "max_consecutive_days" && (
        <p className="mt-1.5 text-xs text-slate-500">
          Counts the end of last week too, so Fri to Sun plus Mon to Wed is 6 days in a row.
        </p>
      )}

      <div className="mt-3 flex gap-2">
        <button className={primary} onClick={onSave}>
          Save rule
        </button>
        <button className={secondary} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={`${label}: ${on ? "on" : "paused"}`}
      onClick={() => onChange(!on)}
      className={`relative ml-1 h-6 w-11 flex-none rounded-full transition-colors ${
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
