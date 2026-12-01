"use client";

import { useState } from "react";

import { api, ApiError, pictureUrl, type User } from "@/lib/api";

import { Avatar, PictureField } from "./pictures";
import { card, danger, input, Message, PageHeading, primary, secondary } from "./ui";

/** Your login: email, password, and deleting the account. */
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
  return (
    <div className="max-w-2xl space-y-5">
      <PageHeading title="My account" />
      {user.is_guest ? (
        <section className={card}>
          <h3 className="font-medium text-slate-900">You&apos;re trying ShiftSense as a guest</h3>
          <p className="mt-1 text-sm text-slate-600">
            Guest work is deleted after a week. Sign up with an email to keep it and set up your
            own restaurant.
          </p>
          <button className={`${primary} mt-3`} onClick={onSignUp}>
            Sign up
          </button>
        </section>
      ) : (
        <>
          <section className={card}>
            <PictureField
              label="Profile photo"
              hasPicture={user.photo_version !== null}
              preview={
                <Avatar name={user.email ?? "?"} src={pictureUrl.me(user.photo_version)} size={64} />
              }
              upload={api.uploadMyPhoto}
              remove={api.removeMyPhoto}
              onChange={(version) => onUserChanged({ ...user, photo_version: version })}
            />
          </section>
          <section className={card}>
            <h3 className="font-medium text-slate-900">Email</h3>
            <p className="mt-1 text-sm text-slate-700">{user.email}</p>
            <p className="mt-1 text-xs text-slate-500">You log in with this email.</p>
          </section>
          <PasswordForm />
        </>
      )}
      <DeleteAccount user={user} onDeleted={onDeleted} />
    </div>
  );
}

function PasswordForm() {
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
      setOk("Password changed. Use the new one next time you log in.");
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={card}>
      <h3 className="mb-3 font-medium text-slate-900">Change password</h3>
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
        <div>
          <button className={primary} type="submit" disabled={!current || !next || !again || saving}>
            {saving ? "Saving…" : "Change password"}
          </button>
        </div>
      </form>
      <Message error={error} ok={ok} />
    </section>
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
        Deletes your login and your restaurant, with all its staff, shifts and schedules. This
        can&apos;t be undone.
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
