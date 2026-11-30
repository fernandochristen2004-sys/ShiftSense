"use client";

// Importing a week of shifts from a photo or PDF of the restaurant's own schedule.
// Upload (or pick a sample) -> the AI reads it -> the manager checks and edits every
// row -> "Add to my week" saves the shifts and places the named people where the
// rules allow (api/imports.py). Typing shifts by hand is the existing shift editor.

import { useEffect, useMemo, useRef, useState } from "react";

import {
  ApiError,
  api,
  type ImportReading,
  type ImportedShiftIn,
  type SavedImport,
} from "@/lib/api";
import { LONG_HOURS, SHORT_DAYS, formatDate, shiftCount, showTime } from "@/lib/dates";

const SAMPLES = [
  { file: "typed-schedule.png", label: "Typed sheet" },
  { file: "handwritten-schedule.jpg", label: "Handwritten" },
  { file: "schedule.pdf", label: "PDF" },
];
const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const MAX_MB = 10;

/** One editable row: one role in one shift. Strings, as typed. */
type Row = {
  key: number;
  day: string; // "0".."6" or ""
  start: string; // "HH:MM" or ""
  end: string;
  role: string; // existing or new role, lower case; "" = not chosen
  count: string;
  label: string;
  people: string; // comma-separated names
  aiProblems: string[]; // what the AI flagged; cleared once the row is edited
  edited: boolean; // changed or added by the manager, not just as the AI read it
};

type Stage =
  | { name: "upload" }
  | { name: "reading"; fileName: string }
  | { name: "check"; reading: ImportReading; file: Blob; fileName: string };

export function ImportPanel({
  restaurantId,
  week,
  onSaved,
  onClose,
  onAddByHand,
}: {
  restaurantId: number;
  week: string;
  onSaved: (saved: SavedImport, fileName: string) => void;
  onClose: () => void;
  onAddByHand: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ name: "upload" });
  const [error, setError] = useState<string | null>(null);

  async function read(file: Blob, fileName: string) {
    setError(null);
    if (file.size > MAX_MB * 1024 * 1024) {
      setError(`That file is over ${MAX_MB} MB. Try a smaller photo or fewer pages.`);
      return;
    }
    setStage({ name: "reading", fileName });
    try {
      const reading = await api.readImport(restaurantId, file, fileName);
      setStage({ name: "check", reading, file, fileName });
    } catch (e) {
      setError((e as ApiError).message);
      setStage({ name: "upload" });
    }
  }

  async function readSample(sample: (typeof SAMPLES)[number]) {
    try {
      const response = await fetch(`/samples/${sample.file}`);
      if (!response.ok) throw new Error();
      await read(await response.blob(), sample.file);
    } catch {
      setError("Couldn't load the sample. Try again.");
    }
  }

  return (
    <div className="mb-4 rounded-lg border border-sky-300 bg-sky-50 p-4 text-sm">
      <div className="mb-3 flex items-center gap-4">
        <h2 className="font-semibold">Import shifts for the week of {formatDate(week)}</h2>
        <Steps current={stage.name === "check" ? 2 : 1} />
        <button className="ml-auto text-slate-500 hover:underline" onClick={onClose}>
          Close
        </button>
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-red-800">
          {error}
        </p>
      )}

      {stage.name === "upload" && (
        <Upload
          onFile={(file) => read(file, file.name)}
          onSample={readSample}
          onAddByHand={onAddByHand}
        />
      )}

      {stage.name === "reading" && (
        <div
          className="rounded-lg border border-slate-200 bg-white px-4 py-10 text-center"
          role="status"
        >
          <p className="font-medium">Reading {stage.fileName}…</p>
          <p className="mt-1 text-slate-500">
            This can take up to 30 seconds. Nothing is saved until you&apos;ve checked it.
          </p>
        </div>
      )}

      {stage.name === "check" && (
        <Check
          restaurantId={restaurantId}
          week={week}
          reading={stage.reading}
          file={stage.file}
          onBack={() => setStage({ name: "upload" })}
          onSaved={(saved) => onSaved(saved, stage.fileName)}
        />
      )}
    </div>
  );
}

function Steps({ current }: { current: 1 | 2 }) {
  const steps = ["Upload", "Check", "Add to my week"];
  return (
    <ol className="hidden items-center gap-2 text-xs text-slate-500 sm:flex">
      {steps.map((step, i) => (
        <li key={step} className={i + 1 === current ? "font-medium text-slate-900" : ""}>
          {i + 1}. {step}
          {i < steps.length - 1 && <span className="ml-2 text-slate-300">›</span>}
        </li>
      ))}
    </ol>
  );
}

// Step 1: the file

function Upload({
  onFile,
  onSample,
  onAddByHand,
}: {
  onFile: (file: File) => void;
  onSample: (sample: (typeof SAMPLES)[number]) => void;
  onAddByHand: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div>
      <div
        className={`rounded-lg border-2 border-dashed px-4 py-8 text-center ${
          over ? "border-sky-600 bg-sky-100" : "border-slate-300 bg-white"
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const file = e.dataTransfer.files[0];
          if (file) onFile(file);
        }}
      >
        <p className="text-base font-medium">Drop a photo or PDF of your schedule here</p>
        <p className="mb-3 mt-1 text-slate-500">
          JPG, PNG or PDF, up to {MAX_MB} MB. The AI reads it, then you check every row.
        </p>
        <button className={secondary} onClick={() => input.current?.click()}>
          Choose a file or take a photo
        </button>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="hidden"
          aria-label="Schedule file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFile(file);
            e.target.value = "";
          }}
        />
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-2 text-slate-600">
        No schedule handy? Try a sample:
        {SAMPLES.map((sample) => (
          <button key={sample.file} className={chip} onClick={() => onSample(sample)}>
            {sample.label}
          </button>
        ))}
      </p>
      <p className="mt-2 text-slate-600">
        No photo?{" "}
        <button className="text-sky-800 underline" onClick={onAddByHand}>
          Add shifts one by one
        </button>
      </p>
    </div>
  );
}

// Step 2: check and edit

function Check({
  restaurantId,
  week,
  reading,
  file,
  onBack,
  onSaved,
}: {
  restaurantId: number;
  week: string;
  reading: ImportReading;
  file: Blob;
  onBack: () => void;
  onSaved: (saved: SavedImport) => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => reading.rows.map(fromReading));
  const [roles, setRoles] = useState<string[]>([]);
  const [staff, setStaff] = useState<string[]>([]);
  const [skipped, setSkipped] = useState<Set<string>>(new Set()); // new people not to add
  const [tried, setTried] = useState(false); // Save clicked: show every problem
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.skills(restaurantId), api.employees(restaurantId, false)])
      .then(([skills, employees]) => {
        setRoles(skills.map((s) => s.name));
        setStaff(employees.map((e) => e.display_name));
      })
      .catch((e: ApiError) => setError(e.message));
  }, [restaurantId]);

  const problems = useMemo(() => rowProblems(rows), [rows]);
  const warnings = useMemo(() => rowWarnings(rows), [rows]);
  const newRoles = useMemo(
    () => [...new Set(rows.map((r) => r.role).filter((r) => r && !roles.includes(r)))],
    [rows, roles],
  );
  const newPeople = useMemo(() => newNames(rows, staff), [rows, staff]);
  const blocking = rows.filter((r) => problems.get(r.key)!.length > 0).length;
  const shifts = groupShifts(rows);

  function edit(key: number, change: Partial<Row>) {
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change, aiProblems: [], edited: true } : r)));
  }

  async function save() {
    setTried(true);
    setError(null);
    if (blocking > 0) return;
    setSaving(true);
    try {
      const saved = await api.saveImport(restaurantId, reading.import_id, {
        week_start: week,
        shifts: toShifts(rows),
        new_roles: newRoles,
        new_staff: newPeople
          .filter((p) => !skipped.has(p.name))
          .map((p) => ({ name: p.name, roles: p.roles.filter((r) => r) })),
      });
      onSaved(saved);
    } catch (e) {
      setError((e as ApiError).message);
      setSaving(false);
    }
  }

  // The file gets the full width above the rows, so its writing is big enough to check.
  return (
    <div className="space-y-4">
      <Preview file={file} name={reading.file_name} />

      <div className="min-w-0">
        <p className="mb-2 text-slate-600">
          Check every row against your file and change anything that&apos;s wrong. One row is one
          role in one shift; rows with the same day, times and label become one shift. Highlighted
          rows need a look.
        </p>
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full min-w-[860px] table-fixed text-left">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="w-[84px] px-2 py-1.5 font-normal">Day</th>
                <th className="w-[124px] px-2 py-1.5 font-normal">Start</th>
                <th className="w-[124px] px-2 py-1.5 font-normal">End</th>
                <th className="w-[140px] px-2 py-1.5 font-normal">Role</th>
                <th className="w-[70px] px-2 py-1.5 font-normal">Need</th>
                <th className="w-[110px] px-2 py-1.5 font-normal">Label</th>
                <th className="px-2 py-1.5 font-normal">People</th>
                <th className="w-[56px] px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                // Before "Add" is clicked only a too-long shift shows: it's usually an AM/PM slip
                // made while editing, so it's worth saying straight away.
                const all = problems.get(row.key)!;
                const mustFix = tried ? all : all.filter((p) => p === tooLong(row));
                const notes = [
                  ...row.aiProblems,
                  ...warnings.get(row.key)!,
                  ...mustFix.filter((p) => !row.aiProblems.includes(p)),
                ];
                const flagged = notes.length > 0;
                return (
                  <RowView
                    key={row.key}
                    row={row}
                    roles={roles}
                    newRoles={newRoles}
                    notes={notes}
                    flagged={flagged}
                    onChange={(change) => edit(row.key, change)}
                    onCopy={() =>
                      setRows((all) => {
                        const i = all.findIndex((r) => r.key === row.key);
                        const copy = { ...row, key: nextKey(), aiProblems: [], edited: true, people: "" };
                        return [...all.slice(0, i + 1), copy, ...all.slice(i + 1)];
                      })
                    }
                    onRemove={() => setRows((all) => all.filter((r) => r.key !== row.key))}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
        <button
          className={`${secondary} mt-2`}
          onClick={() =>
            setRows((all) => [
              ...all,
              {
                key: nextKey(),
                day: "",
                start: "",
                end: "",
                role: "",
                count: "1",
                label: "",
                people: "",
                aiProblems: [],
                edited: true,
              },
            ])
          }
        >
          + Add a row
        </button>

        {(newPeople.length > 0 || newRoles.length > 0) && (
          <div className="mt-3 rounded-md border border-slate-200 bg-white p-3">
            <p className="font-medium">New to ShiftSense</p>
            {newRoles.length > 0 && (
              <p className="mt-1 text-slate-600">
                Role{newRoles.length > 1 ? "s" : ""} {newRoles.join(", ")} will be added.
              </p>
            )}
            {newPeople.length > 0 && (
              <ul className="mt-1 space-y-1">
                {newPeople.map((p) => (
                  <li key={p.name}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={!skipped.has(p.name)}
                        onChange={(e) =>
                          setSkipped((s) => {
                            const next = new Set(s);
                            if (e.target.checked) next.delete(p.name);
                            else next.add(p.name);
                            return next;
                          })
                        }
                      />
                      Add <span className="font-medium">{p.name}</span> to staff
                      {p.roles.length > 0 && (
                        <span className="text-slate-500">({p.roles.join(", ")})</span>
                      )}
                    </label>
                  </li>
                ))}
                <li className="text-xs text-slate-500">
                  New staff start as available any time, up to 40 hours a week, so they&apos;re
                  placed as in your file. Set days they can&apos;t work on the Team page.
                </li>
              </ul>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-red-800">
            {error}
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
          {tried && blocking > 0 && (
            <span className="mr-auto text-amber-800">
              Fix the highlighted rows to continue.
            </span>
          )}
          <button className={secondary} onClick={onBack} disabled={saving}>
            Back
          </button>
          <button className={primary} onClick={save} disabled={saving || rows.length === 0}>
            {saving ? "Adding…" : `Add ${shiftCount(shifts)} to my week`}
          </button>
        </div>
      </div>
    </div>
  );
}

function RowView({
  row,
  roles,
  newRoles,
  notes,
  flagged,
  onChange,
  onCopy,
  onRemove,
}: {
  row: Row;
  roles: string[];
  newRoles: string[];
  notes: string[];
  flagged: boolean;
  onChange: (change: Partial<Row>) => void;
  onCopy: () => void;
  onRemove: () => void;
}) {
  const [typingRole, setTypingRole] = useState(false);
  const shade = flagged ? "bg-amber-50" : "";
  const field = "w-full rounded border border-slate-300 bg-white px-1.5 py-1";
  const options = [...roles, ...newRoles.filter((r) => !roles.includes(r))];

  return (
    <>
      <tr className={`${shade} ${flagged ? "" : "border-b border-slate-100"}`}>
        <td className="px-1.5 py-1">
          <select
            className={field}
            value={row.day}
            aria-label="Day"
            onChange={(e) => onChange({ day: e.target.value })}
          >
            <option value="">Day…</option>
            {SHORT_DAYS.map((d, i) => (
              <option key={d} value={String(i)}>
                {d}
              </option>
            ))}
          </select>
        </td>
        <td className="px-1.5 py-1">
          <input
            type="time"
            className={field}
            value={row.start}
            aria-label="Start"
            onChange={(e) => onChange({ start: e.target.value })}
          />
        </td>
        <td className="px-1.5 py-1">
          <input
            type="time"
            className={field}
            value={row.end}
            aria-label="End"
            onChange={(e) => onChange({ end: e.target.value })}
          />
        </td>
        <td className="px-1.5 py-1">
          {typingRole ? (
            <input
              className={field}
              autoFocus
              placeholder="New role"
              aria-label="New role"
              value={row.role}
              onChange={(e) => onChange({ role: e.target.value.toLowerCase() })}
              onBlur={() => setTypingRole(false)}
            />
          ) : (
            <select
              className={field}
              value={row.role}
              aria-label="Role"
              onChange={(e) => {
                if (e.target.value === "__new") {
                  onChange({ role: "" });
                  setTypingRole(true);
                } else onChange({ role: e.target.value });
              }}
            >
              <option value="">Role…</option>
              {options.map((r) => (
                <option key={r} value={r}>
                  {r}
                  {roles.includes(r) ? "" : " (new)"}
                </option>
              ))}
              <option value="__new">+ New role…</option>
            </select>
          )}
        </td>
        <td className="px-1.5 py-1">
          <input
            type="number"
            min={1}
            max={50}
            className={field}
            value={row.count}
            aria-label="How many"
            onChange={(e) => onChange({ count: e.target.value })}
          />
        </td>
        <td className="px-1.5 py-1">
          <input
            className={`${field} placeholder:italic placeholder:text-slate-400`}
            value={row.label}
            placeholder="No label"
            aria-label="Label"
            onChange={(e) => onChange({ label: e.target.value })}
          />
        </td>
        <td className="px-1.5 py-1">
          <input
            className={`${field} placeholder:italic placeholder:text-slate-400`}
            value={row.people}
            placeholder="No one yet"
            aria-label="People"
            onChange={(e) => onChange({ people: e.target.value })}
          />
        </td>
        <td className="whitespace-nowrap px-1.5 py-1 text-slate-500">
          <button
            className="px-1 hover:text-slate-900"
            aria-label="Copy row"
            title="Copy row"
            onClick={onCopy}
          >
            ⧉
          </button>
          <button
            className="px-1 hover:text-red-700"
            aria-label="Remove row"
            title="Remove row"
            onClick={onRemove}
          >
            ✕
          </button>
        </td>
      </tr>
      {flagged && (
        <tr className={`${shade} border-b border-slate-100`}>
          <td colSpan={8} className="px-2 pb-1.5 text-xs text-amber-800">
            ⚠ {notes.join(" ")}
          </td>
        </tr>
      )}
    </>
  );
}

/** The uploaded file beside the table, to compare against. */
function isPdf(file: Blob, name: string): boolean {
  return file.type === "application/pdf" || name.toLowerCase().endsWith(".pdf");
}

function Preview({ file, name }: { file: Blob; name: string }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2">
      <p className="mb-1 truncate text-xs text-slate-500">{name}</p>
      {isPdf(file, name) ? (
        <iframe
          src={`${url}#view=FitH&toolbar=0`}
          title={`${name} (your file)`}
          className="h-[480px] w-full rounded"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a local file, not a page asset
        <img
          src={url}
          alt={`${name} (your file)`}
          className="mx-auto max-h-[560px] w-auto max-w-full rounded object-contain"
        />
      )}
    </div>
  );
}

// From the AI's rows to editable ones, and back to shifts

let keys = 0;
function nextKey(): number {
  keys += 1;
  return keys;
}

function fromReading(row: ImportReading["rows"][number]): Row {
  return {
    key: nextKey(),
    day: row.day === null ? "" : String(row.day),
    start: row.start_time?.slice(0, 5) ?? "",
    end: row.end_time?.slice(0, 5) ?? "",
    role: row.role ?? row.role_written?.toLowerCase() ?? "",
    count: row.count === null ? "" : String(row.count),
    label: row.label ?? "",
    people: row.names.join(", "),
    aiProblems: row.problems.map(friendlier),
    edited: false,
  };
}

/** A role the restaurant doesn't have yet isn't an error here: it's added on save. */
function friendlier(problem: string): string {
  const role = problem.match(/^"(.+)" isn't one of your roles\.$/)?.[1];
  return role
    ? `New role "${role.toLowerCase()}": it'll be added when you save. Choose another role if that's wrong.`
    : problem;
}

function names(row: Row): string[] {
  return row.people
    .split(",")
    .map((n) => n.trim().replace(/\s+/g, " "))
    .filter(Boolean);
}

function groupKey(row: Row): string {
  return [row.day, row.start, row.end, row.label.trim().toLowerCase()].join("|");
}

function groupShifts(rows: Row[]): number {
  return new Set(rows.map(groupKey)).size;
}

/** What must be fixed before saving, per row. */
function rowProblems(rows: Row[]): Map<number, string[]> {
  const seen = new Map<string, number>(); // shift + role -> first row
  const problems = new Map<number, string[]>();
  for (const row of rows) {
    const list: string[] = [];
    if (row.day === "") list.push("Choose a day.");
    if (!row.start || !row.end) list.push("Fill in the start and end time.");
    else if (row.start === row.end) list.push("Start and end can't be the same.");
    else if (tooLong(row)) list.push(tooLong(row)!);
    if (!row.role.trim()) list.push("Choose a role.");
    const count = Number(row.count);
    if (!Number.isInteger(count) || count < 1 || count > 50) list.push("Need must be 1 to 50.");
    else if (names(row).length > count)
      list.push(
        `${names(row).length} people for ${count} place${count === 1 ? "" : "s"}: raise Need or remove a name.`,
      );
    const key = `${groupKey(row)}|${row.role}`;
    if (row.role && seen.has(key))
      list.push("This shift already has this role in another row: combine them.");
    else seen.set(key, row.key);
    problems.set(row.key, list);
  }
  return problems;
}

/**
 * Things that look like a slip but might be meant, so they're highlighted without blocking
 * the save. Unlike the AI's notes they're worked out from the row as it is now, so an edit
 * that causes one shows it straight away.
 */
function rowWarnings(rows: Row[]): Map<number, string[]> {
  // The usual times for each day + label, e.g. most "Tue Dinner" rows run 17:00-23:00.
  const usual = new Map<string, string>();
  const byShift = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (row.day === "" || !row.label.trim() || !row.start || !row.end) continue;
    const name = `${row.day}|${row.label.trim().toLowerCase()}`;
    const times = byShift.get(name) ?? new Map<string, number>();
    const window = `${row.start}|${row.end}`;
    times.set(window, (times.get(window) ?? 0) + 1);
    byShift.set(name, times);
  }
  // Times that don't agree within a day + label: with a clear majority only the odd rows are
  // flagged. On a tie (e.g. two rows, two times) the slip is most likely in a row the manager
  // just changed, so only edited rows are flagged; if none or all were edited, every row is.
  const tied = new Map<string, string[]>();
  for (const [name, times] of byShift) {
    if (times.size < 2) continue;
    const [top, second] = [...times.entries()].sort((a, b) => b[1] - a[1]);
    if (top[1] > second[1]) usual.set(name, top[0]);
    else tied.set(name, [...times.keys()]);
  }
  const editedIn = new Map<string, { edited: number; total: number }>();
  for (const row of rows) {
    const name = `${row.day}|${row.label.trim().toLowerCase()}`;
    if (!tied.has(name) || !row.start || !row.end) continue;
    const seen = editedIn.get(name) ?? { edited: 0, total: 0 };
    editedIn.set(name, { edited: seen.edited + (row.edited ? 1 : 0), total: seen.total + 1 });
  }
  const onlyEdited = (name: string) => {
    const seen = editedIn.get(name);
    return seen !== undefined && seen.edited > 0 && seen.edited < seen.total;
  };

  const warnings = new Map<number, string[]>();
  for (const row of rows) {
    const list: string[] = [];
    const count = Number(row.count);
    const open = count - names(row).length;
    if (Number.isInteger(count) && count >= 1 && count <= 50 && open > 0)
      list.push(
        open === count
          ? `No one named: ${seats(open)} you can fill after adding.`
          : `${open} of ${count} places ${open === 1 ? "has" : "have"} no one named: ${seats(open)} you can fill after adding.`,
      );
    const name = `${row.day}|${row.label.trim().toLowerCase()}`;
    const window = usual.get(name);
    const mine = `${row.start}|${row.end}`;
    const others = (tied.get(name) ?? []).filter((w) => w !== mine);
    if (row.start && row.end && others.length > 0 && (row.edited || !onlyEdited(name))) {
      const times = others.map((w) => w.split("|").map(showTime).join(" to ")).join(" or ");
      list.push(
        `Another ${SHORT_DAYS[Number(row.day)]} ${row.label.trim()} row is ${times}, so they become ` +
          `separate shifts. Use the same times to keep them together.`,
      );
    } else if (window && window !== mine) {
      const [start, end] = window.split("|");
      list.push(
        `Other ${SHORT_DAYS[Number(row.day)]} ${row.label.trim()} rows are ${showTime(start)} to ` +
          `${showTime(end)}, so this one becomes a separate shift. Use the same times to keep them together.`,
      );
    }
    warnings.set(row.key, list);
  }
  return warnings;
}

function seats(n: number): string {
  return n === 1 ? "an empty seat" : `${n} empty seats`;
}

/** A shift over the longest allowed (the server refuses it), or null. */
function tooLong(row: Row): string | null {
  const hours = lengthInHours(row.start, row.end);
  return hours !== null && hours > LONG_HOURS
    ? `This shift is ${hours} hours long; the most is ${LONG_HOURS}. Check AM and PM.`
    : null;
}

/** "17:00" to "11:00" -> 18 (an end before the start is the next day). Null if not filled in. */
function lengthInHours(start: string, end: string): number | null {
  if (!start || !end || start === end) return null;
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const length = (minutes(end) - minutes(start) + 24 * 60) % (24 * 60);
  return Math.round((length / 60) * 10) / 10;
}

function toShifts(rows: Row[]): ImportedShiftIn[] {
  const shifts = new Map<string, ImportedShiftIn>();
  for (const row of rows) {
    const key = groupKey(row);
    if (!shifts.has(key)) {
      shifts.set(key, {
        weekday: Number(row.day),
        start_time: row.start,
        end_time: row.end,
        label: row.label.trim() || null,
        requirements: [],
      });
    }
    shifts.get(key)!.requirements.push({
      role: row.role.trim().toLowerCase(),
      count: Number(row.count),
      min_count: 0, // empty seats are shown and confirmed, not refused
      people: names(row),
    });
  }
  return [...shifts.values()];
}

/** Names not on the staff list (whole name, or a first name only one person has). */
function newNames(rows: Row[], staff: string[]): { name: string; roles: string[] }[] {
  const lower = staff.map((s) => s.toLowerCase());
  const known = (name: string) => {
    const n = name.toLowerCase();
    if (lower.includes(n)) return true;
    return lower.filter((s) => s.split(" ")[0] === n).length >= 1;
  };
  const found = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const name of names(row)) {
      if (known(name)) continue;
      const key = [...found.keys()].find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
      if (!found.has(key)) found.set(key, new Set());
      if (row.role) found.get(key)!.add(row.role);
    }
  }
  return [...found].map(([name, roles]) => ({ name, roles: [...roles] }));
}

const primary =
  "rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700 disabled:opacity-50";
const secondary =
  "rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50";
const chip =
  "rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs hover:bg-slate-100";
