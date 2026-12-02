"use client";

import { useEffect, useState } from "react";

import { api, ApiError, pictureUrl, type Restaurant, type Role, type Settings } from "@/lib/api";

import { Logo, PictureField } from "./pictures";
import { COUNTRIES } from "./phone";
import { timezones } from "./setup";
import { card, danger, input, Message, PageHeading, primary, secondary } from "./ui";

/** The restaurant's name, timezone and roles. */
export function SettingsPage({
  restaurantId,
  onChanged,
}: {
  restaurantId: number;
  onChanged: (restaurant: Restaurant) => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [reloads, setReloads] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .settings(restaurantId)
      .then((found) => !cancelled && setSettings(found))
      .catch((e: ApiError) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [restaurantId, reloads]);

  if (!settings) {
    return (
      <>
        <PageHeading title="Settings" />
        {error ? <Message error={error} /> : <p className="text-sm text-slate-500">Loading…</p>}
      </>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[3_1_460px] flex-col gap-6">
      <Basics
        key={`${settings.name}|${settings.timezone}|${settings.country}`}
        restaurantId={restaurantId}
        settings={settings}
        onSaved={(restaurant) => {
          onChanged(restaurant);
          setReloads((n) => n + 1);
        }}
      />
      <Roles restaurantId={restaurantId} roles={settings.roles} onChanged={() => setReloads((n) => n + 1)} />
      </div>
      <section className={`${card} min-w-0 flex-[2_1_320px]`}>
        <h3 className="mb-4 text-base font-semibold">Restaurant logo</h3>
        <PictureField
          label="Shown at the top of every page"
          keepTransparency
          hasPicture={settings.logo_version !== null}
          preview={<Logo src={pictureUrl.logo(restaurantId, settings.logo_version)} size={64} />}
          upload={(picture) => api.uploadLogo(restaurantId, picture)}
          remove={() => api.removeLogo(restaurantId)}
          onChange={async (version) => {
            setSettings({ ...settings, logo_version: version });
            const updated = (await api.restaurants()).find((r) => r.id === restaurantId);
            if (updated) onChanged(updated); // the sidebar shows the new logo
          }}
        />
      </section>
    </div>
  );
}

function Basics({
  restaurantId,
  settings,
  onSaved,
}: {
  restaurantId: number;
  settings: Settings;
  onSaved: (restaurant: Restaurant) => void;
}) {
  const [name, setName] = useState(settings.name);
  const [timezone, setTimezone] = useState(settings.timezone);
  const [country, setCountry] = useState(settings.country ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const changed =
    name.trim() !== settings.name ||
    timezone !== settings.timezone ||
    country !== (settings.country ?? "");

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body: { name?: string; timezone?: string; country?: string | null } = {};
      if (name.trim() !== settings.name) body.name = name;
      if (timezone !== settings.timezone) body.timezone = timezone;
      if (country !== (settings.country ?? "")) body.country = country || null;
      onSaved(await api.updateRestaurant(restaurantId, body));
      setOk("Saved.");
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={card}>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="text-sm sm:col-span-2">
          <span className="mb-1.5 block font-semibold text-slate-700">Restaurant name</span>
          <input
            className={input}
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setOk(null);
            }}
          />
        </label>
        <label className="text-sm">
          <span className="mb-1.5 block font-semibold text-slate-700">Country</span>
          <select
            className={input}
            value={country}
            onChange={(e) => {
              setCountry(e.target.value);
              setOk(null);
            }}
          >
            <option value="">Not set</option>
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.flag} {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1.5 block font-semibold text-slate-700">Time zone</span>
          <select
            className={input}
            value={timezone}
            disabled={settings.timezone_locked}
            onChange={(e) => {
              setTimezone(e.target.value);
              setOk(null);
            }}
          >
            {[...new Set([settings.timezone, ...timezones()])].map((zone) => (
              <option key={zone}>{zone}</option>
            ))}
          </select>
          {settings.timezone_locked && (
            <span className="mt-1 block text-xs text-slate-500">
              Locked: shifts already use this time zone.
            </span>
          )}
        </label>
      </div>
      <div className="mt-5">
        <button className={primary} onClick={save} disabled={!changed || !name.trim() || saving}>
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
      <Message error={error} ok={ok} />
    </section>
  );
}

function Roles({
  restaurantId,
  roles,
  onChanged,
}: {
  restaurantId: number;
  roles: Role[];
  onChanged: () => void;
}) {
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function act(action: () => Promise<string>) {
    setError(null);
    setOk(null);
    try {
      setOk(await action());
      setRenaming(null);
      onChanged();
    } catch (e) {
      setError((e as ApiError).message);
    }
  }

  return (
    <section className={card}>
      <h3 className="font-medium text-slate-900">Roles</h3>
      <p className="mb-3 mt-0.5 text-sm text-slate-600">
        Jobs like cook or server. Renaming updates everyone.
      </p>
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
        {roles.map((role) => (
          <li key={role.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            {renaming?.id === role.id ? (
              <form
                className="flex grow flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  act(async () => {
                    const saved = await api.renameRole(restaurantId, role.id, renaming.name);
                    return `Renamed "${role.name}" to "${saved.name}".`;
                  });
                }}
              >
                <input
                  className={`${input} max-w-xs`}
                  value={renaming.name}
                  autoFocus
                  aria-label="Role name"
                  onChange={(e) => setRenaming({ id: role.id, name: e.target.value })}
                />
                <button className={primary} type="submit">
                  Save
                </button>
                <button className={secondary} type="button" onClick={() => setRenaming(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <span className="grow capitalize text-slate-900">{role.name}</span>
                <button
                  className={secondary}
                  onClick={() => setRenaming({ id: role.id, name: role.name })}
                >
                  Rename
                </button>
                <button
                  className={danger}
                  disabled={role.in_use}
                  title={role.in_use ? "In use. Remove it from people and shifts first." : undefined}
                  onClick={() =>
                    act(async () => {
                      await api.deleteRole(restaurantId, role.id);
                      return `Deleted "${role.name}".`;
                    })
                  }
                >
                  Delete
                </button>
              </>
            )}
          </li>
        ))}
        {roles.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No roles yet.</li>}
      </ul>

      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const name = adding;
          act(async () => {
            const saved = await api.addSkill(restaurantId, name);
            setAdding("");
            return `Added "${saved.name}".`;
          });
        }}
      >
        <input
          className={`${input} max-w-xs`}
          placeholder="bartender"
          value={adding}
          maxLength={40}
          aria-label="New role"
          onChange={(e) => setAdding(e.target.value)}
        />
        <button className={secondary} type="submit" disabled={!adding.trim()}>
          Add role
        </button>
      </form>
      <p className="mt-2 text-xs text-slate-500">
        A role in use can&apos;t be deleted. Remove it from people and shifts first.
      </p>
      <Message error={error} ok={ok} />
    </section>
  );
}
