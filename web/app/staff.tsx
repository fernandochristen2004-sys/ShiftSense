"use client";

import { useEffect, useState } from "react";

import {
  api,
  ApiError,
  type Availability,
  type Employee,
  type EmployeeIn,
  type Skill,
  pictureUrl,
  type WeekHours,
  type WeeklyRule,
} from "@/lib/api";
import { describeWindow, formatDate, hhmm, LONG_HOURS, showTime, WEEKDAYS } from "@/lib/dates";

import { Avatar, PictureField } from "./pictures";
import { card, field, input, primary, secondary } from "./ui";

type Tab = "details" | "hours" | "off";

const TABS: { id: Tab; label: string }[] = [
  { id: "details", label: "Details" },
  { id: "hours", label: "Weekly hours" },
  { id: "off", label: "Days off" },
];

/**
 * The Team page. At first the list fills the page; picking someone moves the
 * list to the left and opens them on the right (on a phone, full screen).
 */
export function StaffPage({
  restaurantId,
  week,
  hint = null,
}: {
  restaurantId: number;
  week: string; // the week whose hours the list shows
  hint?: string | null; // what to change here, when coming from the Rules page
}) {
  const [staff, setStaff] = useState<Employee[]>([]);
  const [defaultHours, setDefaultHours] = useState(40); // for new people (Rules page)
  const [skills, setSkills] = useState<Skill[]>([]);
  const [hours, setHours] = useState<WeekHours | null>(null);
  const [showLeavers, setShowLeavers] = useState(false);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<string | null>(null);
  // null = just the list, "new" = the add form, a number = that person.
  const [open, setOpen] = useState<number | "new" | null>(null);
  const [tab, setTab] = useState<Tab>("details");
  const [added, setAdded] = useState(false); // just added: say what to do next
  const [reloads, setReloads] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.employees(restaurantId, showLeavers),
      api.skills(restaurantId),
      api.rules(restaurantId),
      api.weekHours(restaurantId, week),
    ])
      .then(([people, roles, rules, worked]) => {
        if (cancelled) return;
        setStaff(people);
        setSkills(roles);
        setDefaultHours(rules.default_max_hours);
        setHours(worked);
      })
      .catch((e: ApiError) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [restaurantId, showLeavers, week, reloads]);

  const reload = () => setReloads((n) => n + 1);
  const person = typeof open === "number" ? staff.find((e) => e.id === open) : undefined;
  const worked = new Map(hours?.hours.map((h) => [h.employee_id, h.hours]) ?? []);
  const shown = staff.filter(
    (e) =>
      e.display_name.toLowerCase().includes(query.trim().toLowerCase()) &&
      (role === null || e.skills.includes(role)),
  );
  const noHours = staff.filter((e) => e.status === "active" && e.weekdays.length === 0).length;
  const split = open !== null;

  function pick(id: number | "new", firstTab: Tab = "details") {
    setOpen(id);
    setTab(firstTab);
    setAdded(false);
  }

  const list = (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200 px-4 py-3">
        <input
          className={`${field} min-w-0 grow ${split ? "" : "sm:max-w-xs"}`}
          placeholder="Search people"
          aria-label="Search people"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {!split && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by role">
            {[null, ...skills.map((s) => s.name)].map((name) => (
              <button
                key={name ?? "all"}
                onClick={() => setRole(name)}
                aria-pressed={role === name}
                className={`rounded-full border px-3 py-1 text-[13px] font-semibold capitalize ${
                  role === name
                    ? "border-brand-600 bg-brand-50 text-brand-700"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {name ?? "All"}
              </button>
            ))}
          </div>
        )}
        {!split && (
          <label className="ml-auto flex items-center gap-2 text-[13px] text-slate-600">
            <input
              type="checkbox"
              checked={showLeavers}
              onChange={(e) => setShowLeavers(e.target.checked)}
            />
            Show people who left
          </label>
        )}
        <button
          className={split ? secondary : primary}
          onClick={() => pick("new")}
          aria-label="Add person"
        >
          {split ? "+" : "+ Add person"}
        </button>
      </div>

      {!split && (
        <p className="px-4 py-2.5 text-[13px] text-slate-600">
          <b className="text-slate-900">
            {staff.length} {staff.length === 1 ? "person" : "people"}
          </b>
          {noHours > 0 && ` · ${noHours} ${noHours === 1 ? "has" : "have"} no hours set`}
        </p>
      )}

      {split ? (
        <ul className="max-h-[70vh] overflow-y-auto">
          {shown.map((e) => (
            <li key={e.id}>
              <button
                onClick={() => pick(e.id, tab)}
                aria-current={open === e.id ? "true" : undefined}
                className={`flex w-full items-center gap-2.5 border-b border-slate-100 px-3.5 py-2.5 text-left ${
                  open === e.id ? "bg-brand-50" : "hover:bg-slate-50"
                } ${e.status === "inactive" ? "opacity-60" : ""}`}
              >
                <Avatar
                  name={e.display_name}
                  src={pictureUrl.photo(restaurantId, e.id, e.photo_version)}
                  size={30}
                />
                <span className="flex min-w-0 grow flex-col">
                  <span
                    className={`truncate text-sm font-semibold ${
                      open === e.id ? "text-brand-700" : "text-slate-900"
                    }`}
                  >
                    {e.display_name}
                  </span>
                  <span className="truncate text-xs text-slate-600">
                    {e.skills.join(", ") || "No roles"}
                  </span>
                </span>
                <span className="flex flex-none flex-col items-end gap-1">
                  <Days weekdays={e.weekdays} small />
                  <WeekHoursText worked={worked.get(e.id) ?? 0} person={e} source={hours?.source} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Name</th>
                <th className="px-4 py-2.5 font-semibold">Roles</th>
                <th className="px-4 py-2.5 font-semibold">Available</th>
                <th className="px-4 py-2.5 font-semibold">
                  Week of {formatDate(week)}
                  {hours?.source === "draft" && <span className="font-normal"> (draft)</span>}
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr
                  key={e.id}
                  className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${
                    e.status === "inactive" ? "text-slate-400" : ""
                  }`}
                  onClick={() => pick(e.id)}
                >
                  <td className="px-4 py-2">
                    <button
                      className="flex items-center gap-2.5 text-left font-semibold"
                      onClick={(event) => {
                        event.stopPropagation();
                        pick(e.id);
                      }}
                    >
                      <Avatar
                        name={e.display_name}
                        src={pictureUrl.photo(restaurantId, e.id, e.photo_version)}
                        size={30}
                      />
                      {e.display_name}
                      {e.status === "inactive" && (
                        <span className="text-xs font-normal">(left)</span>
                      )}
                    </button>
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {e.skills.join(", ") || <em className="text-slate-400">none</em>}
                  </td>
                  <td className="px-4 py-2">
                    <Days weekdays={e.weekdays} />
                  </td>
                  <td className="min-w-44 px-4 py-2">
                    <HoursBar worked={worked.get(e.id) ?? 0} person={e} source={hours?.source} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length === 0 && staff.length > 0 && (
        <p className="px-4 py-6 text-center text-sm text-slate-500">No one matches.</p>
      )}
      {staff.length === 0 && (
        <p className="px-4 py-10 text-center text-sm text-slate-500">
          No one yet. Add the people who work here.
        </p>
      )}
    </section>
  );

  return (
    <div className="space-y-4">
      {split && (
        <button
          className="text-sm font-semibold text-brand-700 hover:underline lg:hidden"
          onClick={() => setOpen(null)}
        >
          ‹ Team
        </button>
      )}

      {hint && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{hint}</p>}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {!split ? (
        list
      ) : (
        <div className="flex items-start gap-5">
          <div className="hidden w-[380px] flex-none lg:block">{list}</div>
          <section className={`${card} min-w-0 grow`}>
            {open === "new" ? (
              <>
                <div className="mb-4 flex items-center">
                  <h2 className="text-lg font-semibold">Add a person</h2>
                  <button className={`${secondary} ml-auto`} onClick={() => setOpen(null)}>
                    Close
                  </button>
                </div>
                <PersonForm
                  key="new"
                  restaurantId={restaurantId}
                  skills={skills}
                  defaultHours={defaultHours}
                  onSkillAdded={reload}
                  onSaved={(saved) => {
                    reload();
                    pick(saved.id, "hours");
                    setAdded(true);
                  }}
                />
              </>
            ) : (
              person && (
                <>
                  <div className="mb-4 flex items-center gap-3">
                    <Avatar
                      name={person.display_name}
                      src={pictureUrl.photo(restaurantId, person.id, person.photo_version)}
                      size={44}
                    />
                    <div className="min-w-0 grow">
                      <h2 className="truncate text-xl font-bold">{person.display_name}</h2>
                      <p className="truncate text-[13px] text-slate-600">
                        {round(worked.get(person.id) ?? 0)} / {person.max_hours} h this week
                        {person.skills.length > 0 && ` · ${person.skills.join(", ")}`}
                      </p>
                    </div>
                    <button className={secondary} onClick={() => setOpen(null)}>
                      Close
                    </button>
                  </div>

                  <div className="mb-5 flex gap-6 border-b border-slate-200" role="tablist">
                    {TABS.map((t) => (
                      <button
                        key={t.id}
                        role="tab"
                        aria-selected={tab === t.id}
                        onClick={() => {
                          setTab(t.id);
                          setAdded(false);
                        }}
                        className={`-mb-px border-b-2 px-0.5 pb-2.5 text-sm font-semibold ${
                          tab === t.id
                            ? "border-brand-600 text-brand-700"
                            : "border-transparent text-slate-500 hover:text-slate-700"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {tab === "details" && (
                    <PersonForm
                      key={person.id}
                      restaurantId={restaurantId}
                      skills={skills}
                      person={person}
                      onSkillAdded={reload}
                      onPhotoChanged={reload}
                      onSaved={(saved) => {
                        if (saved.status === "inactive") setShowLeavers(true); // keep them on screen
                        reload();
                      }}
                    />
                  )}
                  {tab === "hours" && (
                    <WeeklyHours
                      key={`h-${person.id}`}
                      restaurantId={restaurantId}
                      person={person}
                      justAdded={added}
                      onSaved={reload}
                    />
                  )}
                  {tab === "off" && (
                    <DaysOff key={`o-${person.id}`} restaurantId={restaurantId} person={person} />
                  )}
                </>
              )
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/** M T W T F S S, filled on the days someone has weekly hours. */
function Days({ weekdays, small = false }: { weekdays: number[]; small?: boolean }) {
  if (weekdays.length === 0) {
    return (
      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-amber-800">
        Not set yet
      </span>
    );
  }
  const size = small ? "h-[13px] w-[13px] text-[8px] rounded-[3px]" : "h-4 w-4 text-[9px] rounded";
  return (
    <span className="flex gap-0.5" aria-label={`Works ${weekdays.map((d) => WEEKDAYS[d]).join(", ")}`}>
      {"MTWTFSS".split("").map((letter, day) => (
        <span
          key={day}
          aria-hidden="true"
          className={`inline-flex items-center justify-center font-bold ${size} ${
            weekdays.includes(day) ? "bg-brand-200 text-brand-700" : "bg-slate-100 text-slate-400"
          }`}
        >
          {letter}
        </span>
      ))}
    </span>
  );
}

function round(hours: number): number {
  return Math.round(hours * 10) / 10;
}

/** "16 / 25 h", bold amber once they're at their most. */
function WeekHoursText({
  worked,
  person,
  source,
}: {
  worked: number;
  person: Employee;
  source: WeekHours["source"] | undefined;
}) {
  if (!source) return <span className="text-xs text-slate-400">{person.max_hours} h max</span>;
  const full = person.max_hours > 0 && worked >= person.max_hours;
  return (
    <span className={`text-xs whitespace-nowrap ${full ? "font-bold text-amber-700" : "text-slate-700"}`}>
      {round(worked)} / {person.max_hours} h
    </span>
  );
}

function HoursBar({
  worked,
  person,
  source,
}: {
  worked: number;
  person: Employee;
  source: WeekHours["source"] | undefined;
}) {
  if (!source) return <WeekHoursText worked={worked} person={person} source={source} />;
  const full = person.max_hours > 0 && worked >= person.max_hours;
  const share = person.max_hours > 0 ? Math.min(100, Math.round((100 * worked) / person.max_hours)) : 0;
  return (
    <span className="flex items-center gap-2">
      <span className="h-1.5 grow overflow-hidden rounded-full bg-slate-200">
        <span
          className={`block h-1.5 ${full ? "bg-amber-600" : "bg-brand-600"}`}
          style={{ width: `${share}%` }}
        />
      </span>
      <WeekHoursText worked={worked} person={person} source={source} />
    </span>
  );
}

// Details and roles

function PersonForm({
  restaurantId,
  skills,
  person,
  onSkillAdded,
  onPhotoChanged,
  onSaved,
  defaultHours = 40,
}: {
  restaurantId: number;
  skills: Skill[];
  person?: Employee;
  defaultHours?: number;
  onSkillAdded: () => void;
  onPhotoChanged?: () => void;
  onSaved: (saved: Employee) => void;
}) {
  const [form, setForm] = useState({
    display_name: person?.display_name ?? "",
    max_hours: String(person?.max_hours ?? defaultHours),
    target_hours: person?.target_hours === null || !person ? "" : String(person.target_hours),
    skills: person?.skills ?? [],
    employee_number: person?.employee_number ?? "",
    phone: person?.phone ?? "",
  });
  const [photo, setPhoto] = useState(person?.photo_version ?? null);
  const [newRole, setNewRole] = useState("");
  const [message, setMessage] = useState<{ tone: "red" | "green"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (field: keyof typeof form) => (value: string) => setForm({ ...form, [field]: value });

  function toggleRole(name: string) {
    setForm({
      ...form,
      skills: form.skills.includes(name)
        ? form.skills.filter((s) => s !== name)
        : [...form.skills, name],
    });
  }

  async function addRole() {
    if (!newRole.trim()) return;
    try {
      const role = await api.addSkill(restaurantId, newRole);
      setForm({ ...form, skills: [...form.skills, role.name] });
      setNewRole("");
      onSkillAdded();
    } catch (e) {
      setMessage({ tone: "red", text: (e as ApiError).message });
    }
  }

  async function save() {
    const body: EmployeeIn = {
      display_name: form.display_name,
      max_hours: Number(form.max_hours),
      target_hours: form.target_hours === "" ? null : Number(form.target_hours),
      skills: form.skills,
      employee_number: form.employee_number || null,
      phone: form.phone || null,
    };
    setSaving(true);
    setMessage(null);
    try {
      const saved = person
        ? await api.updateEmployee(restaurantId, person.id, body)
        : await api.addEmployee(restaurantId, body);
      setMessage({
        tone: "green",
        text: person
          ? "Saved."
          : "Added. Set their weekly hours next.",
      });
      onSaved(saved);
    } catch (e) {
      setMessage({ tone: "red", text: (e as ApiError).message });
    } finally {
      setSaving(false);
    }
  }

  async function setStatus(status: Employee["status"]) {
    if (!person) return;
    setSaving(true);
    try {
      const saved = await api.updateEmployee(restaurantId, person.id, { status });
      setMessage({
        tone: "green",
        text:
          status === "inactive"
            ? "Marked as left. Update the schedule to remove them."
            : "Welcome back. They can be scheduled again.",
      });
      onSaved(saved);
    } catch (e) {
      setMessage({ tone: "red", text: (e as ApiError).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {person && (
        <div className="mb-4">
          <PictureField
            label="Profile photo"
            hasPicture={photo !== null}
            preview={
              <Avatar
                name={form.display_name || person.display_name}
                src={pictureUrl.photo(restaurantId, person.id, photo)}
                size={64}
              />
            }
            upload={(picture) => api.uploadPhoto(restaurantId, person.id, picture)}
            remove={() => api.removePhoto(restaurantId, person.id)}
            onChange={(version) => {
              setPhoto(version);
              onPhotoChanged?.();
            }}
          />
        </div>
      )}

      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <Field label="Name">
          <input
            className={input}
            value={form.display_name}
            onChange={(e) => set("display_name")(e.target.value)}
          />
        </Field>
        <Field label="Phone (optional)">
          <input
            className={input}
            value={form.phone}
            onChange={(e) => set("phone")(e.target.value)}
          />
        </Field>
        <Field label="Most hours a week">
          <input
            className={input}
            type="number"
            min={0}
            max={80}
            step={1}
            value={form.max_hours}
            onChange={(e) => set("max_hours")(e.target.value)}
          />
        </Field>
        <Field label="Hours they'd like (optional)">
          <input
            className={input}
            type="number"
            min={0}
            max={80}
            step={0.5}
            value={form.target_hours}
            onChange={(e) => set("target_hours")(e.target.value)}
          />
        </Field>
        <Field label="Employee number (optional)">
          <input
            className={input}
            value={form.employee_number}
            onChange={(e) => set("employee_number")(e.target.value)}
          />
        </Field>
      </div>

      <div className="mt-4 text-sm">
        <div className="mb-1 text-slate-600">Roles</div>
        <div className="flex flex-wrap gap-2">
          {skills.map((skill) => (
            <label
              key={skill.id}
              className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 ${
                form.skills.includes(skill.name)
                  ? "border-brand-600 bg-brand-50 text-brand-700"
                  : "border-slate-300 bg-white"
              }`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={form.skills.includes(skill.name)}
                onChange={() => toggleRole(skill.name)}
              />
              {skill.name}
            </label>
          ))}
          <span className="flex items-center gap-1">
            <input
              className={`${input} w-32`}
              placeholder="New role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addRole()}
            />
            <button className={secondary} onClick={addRole}>
              Add
            </button>
          </span>
        </div>
      </div>

      {message && <Message {...message} />}

      <div className="mt-4 flex items-center gap-2">
        <button className={primary} disabled={saving} onClick={save}>
          {person ? "Save" : "Add person"}
        </button>
        {person?.status === "active" && (
          <button
            className={`${secondary} ml-auto`}
            disabled={saving}
            onClick={() => setStatus("inactive")}
          >
            Mark as left
          </button>
        )}
        {person?.status === "inactive" && (
          <button
            className={`${secondary} ml-auto`}
            disabled={saving}
            onClick={() => setStatus("active")}
          >
            Bring back
          </button>
        )}
      </div>
    </div>
  );
}

// Weekly hours and days off

function WeeklyHours({
  restaurantId,
  person,
  justAdded,
  onSaved,
}: {
  restaurantId: number;
  person: Employee;
  justAdded: boolean;
  onSaved: () => void;
}) {
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [rules, setRules] = useState<WeeklyRule[]>([]);
  const [message, setMessage] = useState<{ tone: "red" | "green"; text: string } | null>(
    justAdded ? { tone: "green", text: "Added. Set their weekly hours next." } : null,
  );

  useEffect(() => {
    api
      .availability(restaurantId, person.id)
      .then((a) => {
        setAvailability(a);
        setRules(a.weekly.map(trimRule));
      })
      .catch((e: ApiError) => setMessage({ tone: "red", text: e.message }));
  }, [restaurantId, person.id]);

  function changeRule(index: number, change: Partial<WeeklyRule>) {
    setMessage(null);
    setRules(rules.map((rule, i) => (i === index ? { ...rule, ...change } : rule)));
  }

  async function saveWeekly() {
    setMessage(null);
    if (rules.some((r) => !r.start_time || !r.end_time)) {
      setMessage({ tone: "red", text: "Every row needs a start and an end." });
      return;
    }
    try {
      const saved = await api.setWeekly(restaurantId, person.id, rules);
      setAvailability(saved);
      setRules(saved.weekly.map(trimRule));
      setMessage({ tone: "green", text: "Saved. Update the schedule to apply." });
      onSaved();
    } catch (e) {
      setMessage({ tone: "red", text: (e as ApiError).message });
    }
  }

  if (!availability) return <p className="text-sm text-slate-500">Loading…</p>;

  return (
    <div>
      <p className="mb-3 text-[13px] text-slate-600">
        When {person.display_name} can work, every week. 4 PM to 2 AM runs overnight. Same start
        and end means all day.
      </p>

      {rules.length === 0 && (
        <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          No hours yet, so {person.display_name} can&apos;t be scheduled.
        </p>
      )}

      <div className="space-y-2 text-sm">
        {rules.map((rule, index) => (
          <div key={index} className="rounded-lg border border-slate-100 p-2 sm:border-0 sm:p-0">
            <div className="flex flex-wrap items-center gap-2">
              <select
                className={`${field} order-1 w-[calc(100%-2.5rem)] sm:order-none sm:w-40`}
                value={rule.weekday}
                onChange={(e) => changeRule(index, { weekday: Number(e.target.value) })}
              >
                {WEEKDAYS.map((day, i) => (
                  <option key={day} value={i}>
                    {day}
                  </option>
                ))}
              </select>
              <input
                className={`${field} order-3 min-w-0 flex-1 sm:order-none sm:w-32 sm:flex-none`}
                type="time"
                value={rule.start_time}
                onChange={(e) => changeRule(index, { start_time: e.target.value })}
              />
              <span className="order-3 sm:order-none">to</span>
              <input
                className={`${field} order-3 min-w-0 flex-1 sm:order-none sm:w-32 sm:flex-none`}
                type="time"
                value={rule.end_time}
                onChange={(e) => changeRule(index, { end_time: e.target.value })}
              />
              <button
                className="order-2 px-2 text-lg text-slate-400 hover:text-red-600 sm:order-none"
                aria-label="Remove these hours"
                onClick={() => setRules(rules.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </div>
            <WindowNote start={rule.start_time} end={rule.end_time} weekday={rule.weekday} />
          </div>
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <button
          className={secondary}
          onClick={() =>
            setRules([...rules, { weekday: nextDay(rules), start_time: "", end_time: "" }])
          }
        >
          + Add hours
        </button>
        <button className={primary} onClick={saveWeekly}>
          Save weekly hours
        </button>
      </div>

      {message && <Message {...message} />}
    </div>
  );
}

function DaysOff({ restaurantId, person }: { restaurantId: number; person: Employee }) {
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [date, setDate] = useState("");
  const [allDay, setAllDay] = useState(true);
  const [from, setFrom] = useState("10:00");
  const [to, setTo] = useState("16:00");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .availability(restaurantId, person.id)
      .then(setAvailability)
      .catch((e: ApiError) => setError(e.message));
  }, [restaurantId, person.id]);
  const onChange = setAvailability;

  async function add() {
    setError(null);
    if (!date) {
      setError("Pick a date.");
      return;
    }
    try {
      onChange(
        await api.setException(restaurantId, person.id, date, {
          available: !allDay,
          intervals: allDay ? [] : [{ start_time: from, end_time: to }],
          note: note || null,
        }),
      );
      setDate("");
      setNote("");
    } catch (e) {
      setError((e as ApiError).message);
    }
  }

  async function remove(day: string) {
    setError(null);
    try {
      await api.removeException(restaurantId, person.id, day);
      if (!availability) return;
      onChange({
        ...availability,
        exceptions: availability.exceptions.filter((x) => x.date !== day),
      });
    } catch (e) {
      setError((e as ApiError).message);
    }
  }

  if (!availability) {
    return error ? <Message tone="red" text={error} /> : <p className="text-sm text-slate-500">Loading…</p>;
  }

  return (
    <div>
      <p className="mb-3 text-[13px] text-slate-600">Replaces their weekly hours on that date.</p>

      {availability.exceptions.length > 0 && (
        <ul className="mb-3 space-y-1 text-sm">
          {availability.exceptions.map((x) => (
            <li key={x.date} className="flex items-center gap-2">
              <span className="w-28 font-medium">{formatDate(x.date)}</span>
              <span className="grow">
                {x.available
                  ? `Only ${x.intervals.map((i) => `${showTime(i.start_time)}–${showTime(i.end_time)}`).join(", ")}`
                  : "Off all day"}
                {x.note && <span className="text-slate-500"> · {x.note}</span>}
              </span>
              <button
                className="text-xs text-slate-500 hover:text-red-600 hover:underline"
                onClick={() => remove(x.date)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          className={`${input} w-40`}
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          aria-label="Date"
        />
        <select
          className={`${input} w-40`}
          value={allDay ? "off" : "some"}
          onChange={(e) => setAllDay(e.target.value === "off")}
        >
          <option value="off">Off all day</option>
          <option value="some">Only these hours</option>
        </select>
        {!allDay && (
          <>
            <input
              className={`${input} w-28`}
              type="time"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <span>to</span>
            <input
              className={`${input} w-28`}
              type="time"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </>
        )}
        <input
          className={`${input} w-40`}
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button className={secondary} onClick={add}>
          Add
        </button>
      </div>
      {error && <Message tone="red" text={error} />}
    </div>
  );
}

// Small pieces

/** "Tue 06:00 → 15:00 · 9 h" under a row, in amber when it looks like an AM/PM slip.
 *  The same start and end means all day. */
function WindowNote({ start, end, weekday }: { start: string; end: string; weekday: number }) {
  if (start && end && hhmm(start) === hhmm(end)) {
    // The same start and end is a whole day: 24 hours from the start.
    return (
      <p className="mt-0.5 pl-1 text-xs text-slate-500">
        {WEEKDAYS[weekday]}: all day
        {hhmm(start) === "00:00" ? "" : ` (24 h from ${showTime(start)})`}
      </p>
    );
  }
  const window = describeWindow(start, end, weekday);
  if (!window) return null;
  const suspicious = window.hours === 0 || window.hours > LONG_HOURS;
  return (
    <p className={`mt-0.5 pl-1 text-xs ${suspicious ? "text-amber-700" : "text-slate-500"}`}>
      {window.text}
      {window.overnight && !suspicious && " (overnight)"}
      {window.hours > LONG_HOURS && ". Check AM and PM."}
    </p>
  );
}

function trimRule(rule: WeeklyRule): WeeklyRule {
  return { ...rule, start_time: hhmm(rule.start_time), end_time: hhmm(rule.end_time) };
}

/** The first weekday with no hours yet, so "+ Add hours" doesn't repeat Monday. */
function nextDay(rules: WeeklyRule[]): number {
  const used = new Set(rules.map((r) => r.weekday));
  return [0, 1, 2, 3, 4, 5, 6].find((d) => !used.has(d)) ?? 0;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function Message({ tone, text }: { tone: "red" | "green"; text: string }) {
  return (
    <p
      className={`mt-3 rounded-md px-3 py-2 text-sm ${
        tone === "red" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-900"
      }`}
    >
      {text}
    </p>
  );
}

