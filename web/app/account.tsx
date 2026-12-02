"use client";

import { useEffect, useState } from "react";

import { api, ApiError, pictureUrl, type Profile, type User } from "@/lib/api";

import { PhoneInput } from "./phone";
import { Avatar, PictureField } from "./pictures";
import { card, danger, input, Message, primary, secondary } from "./ui";

/** My account: your details on the left, photo and login on the right. */
export function AccountPage({
  user,
  onSignUp,
  onDeleted,
  onUserChanged,
}: {
  user: User;
  onSignUp: () => void;
  onDeleted: () => void;
  onUserChanged: (user: User) => void;
}) {
  const photo = (
    <section className={card}>
      <h3 className="mb-4 text-base font-semibold">Profile photo</h3>
      <PictureField
        label="Shown on your account button"
        hasPicture={user.photo_version !== null}
        preview={
          <Avatar name={user.name ?? user.email ?? "?"} src={pictureUrl.me(user.photo_version)} size={88} />
        }
        upload={api.uploadMyPhoto}
        remove={api.removeMyPhoto}
        onChange={(version) => onUserChanged({ ...user, photo_version: version })}
      />
    </section>
  );

  if (user.is_guest) {
    return (
      <div className="grid max-w-3xl gap-5">
        <section className={card}>
          <h3 className="font-semibold text-slate-900">You&apos;re a guest</h3>
          <p className="mt-1 text-sm text-slate-600">
            Guest work is deleted after 7 days. Sign up to keep it.
          </p>
          <button className={`${primary} mt-3`} onClick={onSignUp}>
            Sign up
          </button>
        </section>
        <DeleteAccount user={user} onDeleted={onDeleted} />
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="min-w-0 flex-[3_1_460px]">
        <Details user={user} onUserChanged={onUserChanged} />
      </div>
      <div className="flex min-w-0 flex-[2_1_320px] flex-col gap-6">
        {photo}
        <Login user={user} />
        <DeleteAccount user={user} onDeleted={onDeleted} />
      </div>
    </div>
  );
}

const PRONOUNS = ["she/her", "he/him", "they/them"];

type Draft = Record<Exclude<keyof Profile, "email" | "visible_to_team">, string> & {
  visible_to_team: boolean;
};

function draftOf(profile: Profile): Draft {
  return {
    first_name: profile.first_name ?? "",
    last_name: profile.last_name ?? "",
    mobile: profile.mobile ?? "",
    home_phone: profile.home_phone ?? "",
    birth_date: profile.birth_date ?? "",
    pronouns: profile.pronouns ?? "",
    employee_number: profile.employee_number ?? "",
    language: profile.language,
    emergency_name: profile.emergency_name ?? "",
    emergency_phone: profile.emergency_phone ?? "",
    visible_to_team: profile.visible_to_team,
  };
}

/** The details form: only fields that changed are sent; an emptied field is cleared. */
function Details({ user, onUserChanged }: { user: User; onUserChanged: (user: User) => void }) {
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => {
    api
      .profile()
      .then((found) => {
        setSaved(draftOf(found));
        setDraft(draftOf(found));
      })
      .catch((e: ApiError) => setError(e.message));
  }, []);

  if (!draft || !saved) {
    return error ? <Message error={error} /> : <p className="text-sm text-slate-500">Loading…</p>;
  }

  const set = <K extends keyof Draft>(key: K) => (value: Draft[K]) => {
    setOk(null);
    setDraft({ ...draft, [key]: value });
  };
  const changes = Object.fromEntries(
    (Object.keys(draft) as (keyof Draft)[])
      .filter((key) => draft[key] !== saved[key])
      .map((key) => [key, typeof draft[key] === "string" ? (draft[key] as string).trim() || null : draft[key]]),
  );
  const dirty = Object.keys(changes).length > 0;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const found = await api.updateProfile(changes);
      setSaved(draftOf(found));
      setDraft(draftOf(found));
      setOk("Saved.");
      const name = [found.first_name, found.last_name].filter(Boolean).join(" ") || null;
      if (name !== user.name) onUserChanged({ ...user, name });
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <section className={`${card} grid gap-5 sm:grid-cols-2`}>
        <Labelled label="First name">
          <input className={input} autoComplete="given-name" value={draft.first_name}
            onChange={(e) => set("first_name")(e.target.value)} />
        </Labelled>
        <Labelled label="Last name">
          <input className={input} autoComplete="family-name" value={draft.last_name}
            onChange={(e) => set("last_name")(e.target.value)} />
        </Labelled>
        <Labelled label="Mobile number" hint="Used to reach you about the schedule.">
          <PhoneInput value={draft.mobile} onChange={set("mobile")} autoComplete="tel" />
        </Labelled>
        <Labelled label="Home number">
          <PhoneInput value={draft.home_phone} onChange={set("home_phone")} />
        </Labelled>
        <Labelled label="Birth date">
          <input className={input} type="date" value={draft.birth_date}
            onChange={(e) => set("birth_date")(e.target.value)} />
        </Labelled>
        <Labelled label="Pronouns">
          <select className={input} value={draft.pronouns} onChange={(e) => set("pronouns")(e.target.value)}>
            <option value="">Prefer not to share</option>
            {PRONOUNS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Labelled>
        <Labelled label="Employee number">
          <input className={input} placeholder="E-1001" value={draft.employee_number}
            onChange={(e) => set("employee_number")(e.target.value)} />
        </Labelled>
        <Labelled label="Language">
          <select className={input} value={draft.language} onChange={(e) => set("language")(e.target.value)}>
            <option value="en">English</option>
          </select>
        </Labelled>
      </section>

      <section className={card}>
        <h3 className="mb-4 text-base font-semibold">Emergency contact</h3>
        <div className="grid gap-5 sm:grid-cols-2">
          <Labelled label="Contact name">
            <input className={input} value={draft.emergency_name}
              onChange={(e) => set("emergency_name")(e.target.value)} />
          </Labelled>
          <Labelled label="Contact number">
            <PhoneInput value={draft.emergency_phone} onChange={set("emergency_phone")} />
          </Labelled>
        </div>
      </section>

      <section className={card}>
        <h3 className="mb-4 text-base font-semibold">Settings</h3>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={draft.visible_to_team}
            onChange={(e) => set("visible_to_team")(e.target.checked)} />
          <span>
            <span className="block font-semibold text-slate-900">Visible to team</span>
            <span className="text-slate-600">Show yourself on the schedule and team list.</span>
          </span>
        </label>
      </section>

      <div className="flex items-center gap-3">
        <button className={primary} type="submit" disabled={!dirty || saving}>
          {saving ? "Saving…" : "Save changes"}
        </button>
        <Message error={error} ok={ok} />
      </div>
    </form>
  );
}

function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm">
      <span className="font-semibold text-slate-700">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

/** Email and password. Changing the email isn't possible yet; the password is. */
function Login({ user }: { user: User }) {
  const [changing, setChanging] = useState(false);
  return (
    <section className={card}>
      <h3 className="mb-4 text-base font-semibold">Login details</h3>
      <p className="text-sm font-semibold text-slate-700">Email address</p>
      <p className="mb-4 mt-1 text-sm break-all text-slate-900">{user.email}</p>
      <div className="flex items-center gap-3">
        <span className="grow">
          <span className="block text-sm font-semibold text-slate-700">Password</span>
          <span className="text-lg tracking-widest text-slate-900" aria-label="Hidden">
            ••••••••••
          </span>
        </span>
        {!changing && (
          <button className={secondary} onClick={() => setChanging(true)}>
            Change password
          </button>
        )}
      </div>
      {changing && <PasswordForm onDone={() => setChanging(false)} />}
    </section>
  );
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function save() {
    setError(null);
    setOk(null);
    if (next !== again) {
      setError("The new passwords don't match.");
      return;
    }
    setSaving(true);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setAgain("");
      setOk("Password changed.");
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      <form
        className="grid max-w-sm gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label>
          <span className="mb-1 block text-slate-600">Current password</span>
          <input
            className={input}
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </label>
        <label>
          <span className="mb-1 block text-slate-600">New password</span>
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <span className="mt-1 block text-xs text-slate-500">At least 8 characters.</span>
        </label>
        <label>
          <span className="mb-1 block text-slate-600">New password again</span>
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </label>
        <div className="flex gap-2">
          <button className={primary} type="submit" disabled={!current || !next || !again || saving}>
            {saving ? "Saving…" : "Change password"}
          </button>
          <button className={secondary} type="button" onClick={onDone}>
            {ok ? "Done" : "Cancel"}
          </button>
        </div>
      </form>
      <Message error={error} ok={ok} />
    </div>
  );
}

function DeleteAccount({ user, onDeleted }: { user: User; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await api.deleteAccount(user.is_guest ? null : password);
      onDeleted();
    } catch (e) {
      setError((e as ApiError).message);
      setDeleting(false);
    }
  }

  return (
    <section className={`${card} border-red-200`}>
      <h3 className="font-medium text-red-800">Delete account</h3>
      <p className="mt-1 text-sm text-slate-600">
        Deletes your account, restaurant and all its data. This can&apos;t be undone.
      </p>
      {!open ? (
        <button className={`${danger} mt-3`} onClick={() => setOpen(true)}>
          Delete my account
        </button>
      ) : (
        <form
          className="mt-3 flex max-w-sm flex-col gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            remove();
          }}
        >
          {!user.is_guest && (
            <label>
              <span className="mb-1 block text-slate-600">Type your password to confirm</span>
              <input
                className={input}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}
          <div className="flex gap-2">
            <button
              className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
              type="submit"
              disabled={deleting || (!user.is_guest && !password)}
            >
              {deleting ? "Deleting…" : "Delete everything"}
            </button>
            <button
              className={secondary}
              type="button"
              onClick={() => {
                setOpen(false);
                setPassword("");
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <Message error={error} />
    </section>
  );
}
