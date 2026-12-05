"use client";

import { useEffect, useState } from "react";

import { api, ApiError, type Employee, type Lock, type Shift, type ShiftIn, type Skill } from "@/lib/api";
import { addDays, describeWindow, formatDay, hhmm, LONG_HOURS } from "@/lib/dates";
import { field as input, secondary } from "./ui";

type Need = { role: string; count: string; min_count: string };

/** Add a shift to the week, or change or remove one. */
export function ShiftEditor({
  restaurantId,
  week,
  shift,
  onSaved,
  onClose,
  onLocksChanged,
}: {
  restaurantId: number;
  week: string;
  shift?: Shift; // missing = adding a new one
  onSaved: (message: string) => void;
  onClose: () => void;
  onLocksChanged?: () => void; // reload the grid's lock icons
}) {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [form, setForm] = useState({
    local_date: shift?.local_date ?? week,
    start_time: shift ? hhmm(shift.local_start) : "07:00",
    end_time: shift ? hhmm(shift.local_end) : "11:00",
    label: shift?.label ?? "",
  });
  const [needs, setNeeds] = useState<Need[]>(
    shift
      ? shift.requirements.map((r) => ({
          role: r.role,
          count: String(r.count),
          min_count: String(r.min_count),
        }))
      : [{ role: "", count: "1", min_count: "1" }],
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .skills(restaurantId)
      .then(setSkills)
      .catch((e: ApiError) => setError(e.message));
  }, [restaurantId]);

  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));

  function changeNeed(index: number, change: Partial<Need>) {
    setNeeds(needs.map((need, i) => (i === index ? { ...need, ...change } : need)));
  }

  function body(): ShiftIn {
    return {
      ...form,
      label: form.label.trim() || null,
      requirements: needs.map((n) => ({
        role: n.role,
        count: Number(n.count),
        min_count: n.min_count === "" ? null : Number(n.min_count),
      })),
    };
  }

  async function run(action: () => Promise<string>) {
    setSaving(true);
    setError(null);
    try {
      onSaved(await action());
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  const save = () => {
    if (needs.length === 0 || needs.some((n) => !n.role)) {
      setError("Pick a role on every row of People needed.");
      return;
    }
    return run(async () => {
      if (shift) {
        // Send only what changed: a published shift can still be renamed.
        const next = body();
        const changes: Partial<ShiftIn> = {};
        if (next.local_date !== shift.local_date) changes.local_date = next.local_date;
        if (next.start_time !== hhmm(shift.local_start)) changes.start_time = next.start_time;
        if (next.end_time !== hhmm(shift.local_end)) changes.end_time = next.end_time;
        if (next.label !== shift.label) changes.label = next.label;
        if (!sameNeeds(next.requirements, shift)) changes.requirements = next.requirements;
        if (Object.keys(changes).length === 0) return "Nothing to change.";
        await api.updateShift(restaurantId, shift.id, changes);
        return changes.label !== undefined && Object.keys(changes).length === 1
          ? "Shift renamed."
          : "Shift changed. Update the schedule to staff it.";
      }
      await api.addShift(restaurantId, body());
      return "Shift added. Update the schedule to staff it.";
    });
  };

  const remove = () =>
    run(async () => {
      if (!shift) return "";
      await api.deleteShift(restaurantId, shift.id);
      return "Shift removed. Update the schedule to apply.";
    });

  return (
    <div className="mb-4 rounded-lg border border-sky-300 bg-sky-50 p-4 text-sm">
      <div className="mb-3 flex items-center">
        <h2 className="font-semibold">
          {shift
            ? `Edit ${shift.label ?? "shift"} · ${formatDay(shift.local_date)}`
            : "Add a shift"}
        </h2>
        <button className="ml-auto text-slate-500 hover:underline" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Day">
          <select
            className={input}
            value={form.local_date}
            onChange={(e) => setForm({ ...form, local_date: e.target.value })}
          >
            {days.map((day) => (
              <option key={day} value={day}>
                {formatDay(day)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Starts">
          <input
            className={input}
            type="time"
            value={form.start_time}
            onChange={(e) => setForm({ ...form, start_time: e.target.value })}
          />
        </Field>
        <Field label="Ends">
          <input
            className={input}
            type="time"
            value={form.end_time}
            onChange={(e) => setForm({ ...form, end_time: e.target.value })}
          />
        </Field>
        <Field label="Name (optional)">
          <input
            className={input}
            placeholder="Breakfast"
            value={form.label}
            onChange={(e) => setForm({ ...form, label: e.target.value })}
          />
        </Field>
      </div>
      <ShiftLength date={form.local_date} start={form.start_time} end={form.end_time} />

      <div className="mt-4">
        <div className="mb-1 text-slate-600">
          People needed <span className="text-xs">(minimum = fewest it can run with)</span>
        </div>
        <div className="space-y-2">
          {needs.map((need, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <select
                className={`${input} w-full sm:w-40`}
                value={need.role}
                onChange={(e) => changeNeed(index, { role: e.target.value })}
              >
                <option value="">Role…</option>
                {skills.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                className={`${input} w-20`}
                type="number"
                min={1}
                max={50}
                value={need.count}
                onChange={(e) => changeNeed(index, { count: e.target.value })}
                aria-label="How many"
              />
              <span className="text-xs text-slate-500">minimum</span>
              <input
                className={`${input} w-20`}
                type="number"
                min={0}
                max={50}
                value={need.min_count}
                onChange={(e) => changeNeed(index, { min_count: e.target.value })}
                aria-label="Minimum"
              />
              <button
                className="px-2 text-slate-400 hover:text-red-600"
                aria-label="Remove this role"
                onClick={() => setNeeds(needs.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button
          className="mt-2 text-sky-800 hover:underline"
          onClick={() => setNeeds([...needs, { role: "", count: "1", min_count: "1" }])}
        >
          + Add a role
        </button>
      </div>

      {error && <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-red-800">{error}</p>}

      {shift && (
        <LockedPeople
          restaurantId={restaurantId}
          week={week}
          shift={shift}
          onChanged={onLocksChanged}
        />
      )}

      <div className="mt-4 flex items-center gap-2">
        <button
          className="rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          disabled={saving}
          onClick={save}
        >
          {shift ? "Save shift" : "Add shift"}
        </button>
        {shift && (
          <button
            className="ml-auto rounded-md border border-red-300 bg-white px-3 py-1.5 text-red-700 hover:bg-red-50 disabled:opacity-50"
            disabled={saving}
            onClick={remove}
          >
            Remove shift
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Who must work this shift, and who must not. The schedule is built around them
 * from the next Update; a call-out still wins over a lock.
 */
function LockedPeople({
  restaurantId,
  week,
  shift,
  onChanged,
}: {
  restaurantId: number;
  week: string;
  shift: Shift;
  onChanged?: () => void;
}) {
  const [locks, setLocks] = useState<Lock[]>([]);
  const [staff, setStaff] = useState<Employee[]>([]);
  const [person, setPerson] = useState("");
  const [role, setRole] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.locks(restaurantId, week), api.employees(restaurantId)])
      .then(([all, people]) => {
        if (cancelled) return;
        setLocks(all.filter((l) => l.shift_id === shift.id));
        setStaff(people.filter((p) => p.status === "active"));
      })
      .catch((e: ApiError) => !cancelled && setMessage({ tone: "error", text: e.message }));
    return () => {
      cancelled = true;
    };
  }, [restaurantId, week, shift.id]);

  const chosen = staff.find((p) => String(p.id) === person);
  // Roles this shift needs that the chosen person can do.
  const roles = shift.requirements.map((r) => r.role).filter((r) => !chosen || chosen.skills.includes(r));
  const pickedRole = roles.includes(role) ? role : (roles[0] ?? "");
  const on = locks.filter((l) => l.kind === "must_work");
  const off = locks.filter((l) => l.kind === "must_not_work");

  async function change(action: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      setLocks((await api.locks(restaurantId, week)).filter((l) => l.shift_id === shift.id));
      setMessage({ tone: "ok", text });
      setPerson("");
      onChanged?.();
    } catch (e) {
      setMessage({ tone: "error", text: (e as ApiError).message });
    } finally {
      setBusy(false);
    }
  }

  const lockOn = () =>
    chosen &&
    change(async () => {
      await api.addLock(restaurantId, {
        shift_id: shift.id,
        employee_id: chosen.id,
        kind: "must_work",
        role: pickedRole,
      });
      return `${chosen.display_name} is locked on as ${pickedRole}. Update the schedule to apply it.`;
    });

  const keepOff = () =>
    chosen &&
    change(async () => {
      await api.addLock(restaurantId, { shift_id: shift.id, employee_id: chosen.id, kind: "must_not_work" });
      return `${chosen.display_name} is kept off. Update the schedule to apply it.`;
    });

  const unlock = (lock: Lock) =>
    change(async () => {
      await api.removeLock(restaurantId, lock.id);
      // Removing a lock frees the solver; it doesn't move anyone by itself.
      return lock.kind === "must_work"
        ? `Lock removed. ${lock.employee_name} stays put until an update needs to move them.`
        : `Lock removed. ${lock.employee_name} can be scheduled here again.`;
    });

  return (
    <div className="mt-5 border-t border-sky-200 pt-4">
      <div className="mb-2">
        <span className="font-semibold">People</span>{" "}
        <span className="text-xs text-slate-600">The schedule is built around these. A call-out still wins.</span>
      </div>

      {locks.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {on.length > 0 && (
            <LockRow label="Always on" locks={on} onRemove={unlock} disabled={busy} />
          )}
          {off.length > 0 && (
            <LockRow label="Kept off" locks={off} onRemove={unlock} disabled={busy} />
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${input} w-48`}
          value={person}
          onChange={(e) => setPerson(e.target.value)}
          aria-label="Person"
        >
          <option value="">Pick someone…</option>
          {staff.map((p) => (
            <option key={p.id} value={p.id}>
              {p.display_name}
            </option>
          ))}
        </select>
        <select
          className={`${input} w-36`}
          value={pickedRole}
          onChange={(e) => setRole(e.target.value)}
          disabled={!chosen || roles.length === 0}
          aria-label="Role"
        >
          {roles.length === 0 ? (
            <option value="">No matching role</option>
          ) : (
            roles.map((r) => (
              <option key={r} value={r}>
                as {r}
              </option>
            ))
          )}
        </select>
        <button className={secondary} disabled={!chosen || !pickedRole || busy} onClick={lockOn}>
          🔒 Always on
        </button>
        <button
          className="px-2 py-1.5 text-slate-700 hover:underline disabled:opacity-40"
          disabled={!chosen || busy}
          onClick={keepOff}
        >
          Keep off
        </button>
      </div>

      {message && (
        <p
          className={`mt-2 rounded-md px-3 py-2 ${
            message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"
          }`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

function LockRow({
  label,
  locks,
  onRemove,
  disabled,
}: {
  label: string;
  locks: Lock[];
  onRemove: (lock: Lock) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-20 text-xs text-slate-600">{label}</span>
      {locks.map((lock) => (
        <span
          key={lock.id}
          className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[13px] ${
            lock.kind === "must_work" ? "bg-brand-100 text-brand-800" : "bg-slate-200 text-slate-700"
          }`}
        >
          {lock.kind === "must_work" ? "🔒 " : ""}
          {lock.employee_name}
          {lock.role && <span className="text-xs opacity-75">· {lock.role}</span>}
          <button
            className="ml-0.5 px-0.5 opacity-60 hover:opacity-100 disabled:opacity-30"
            onClick={() => onRemove(lock)}
            disabled={disabled}
            aria-label={`Remove lock for ${lock.employee_name}`}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

/** "Tue 07:00 → 11:00 · 4 h" under the times; red when the API would refuse it. */
function ShiftLength({ date, start, end }: { date: string; start: string; end: string }) {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const window = describeWindow(start, end, weekday);
  if (!window) return null;
  const tooLong = window.hours === 0 || window.hours > LONG_HOURS;
  return (
    <p className={`mt-1 text-xs ${tooLong ? "text-red-700" : "text-slate-500"}`}>
      {window.text}
      {window.overnight && !tooLong && " (ends the next day)"}
      {window.hours > LONG_HOURS && `. Max ${LONG_HOURS} hours. Check AM and PM.`}
    </p>
  );
}

function sameNeeds(requirements: ShiftIn["requirements"], shift: Shift): boolean {
  const key = (role: string, count: number, min: number) => `${role}:${count}:${min}`;
  const before = shift.requirements.map((r) => key(r.role, r.count, r.min_count)).sort();
  const after = requirements.map((r) => key(r.role, r.count, r.min_count ?? r.count)).sort();
  return before.join() === after.join();
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-slate-600">{label}</span>
      {children}
    </label>
  );
}

