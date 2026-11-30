"use client";

import { useEffect, useState } from "react";

import { api, ApiError, type Template } from "@/lib/api";
import { formatDate, shiftCount } from "@/lib/dates";

import { card, danger, input, Message, PageHeading, primary, secondary } from "./ui";

/** Saved weeks of shifts: rename, delete, or start a week from one. */
export function TemplatesPage({
  restaurantId,
  week,
  onUse,
}: {
  restaurantId: number;
  week: string;
  onUse: (template: Template) => void;
}) {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [reloads, setReloads] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .templates(restaurantId)
      .then((found) => !cancelled && setTemplates(found))
      .catch((e: ApiError) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [restaurantId, reloads]);

  async function act(action: () => Promise<string>) {
    setError(null);
    setOk(null);
    try {
      setOk(await action());
      setRenaming(null);
      setDeleting(null);
      setReloads((n) => n + 1);
    } catch (e) {
      setError((e as ApiError).message);
    }
  }

  const rename = (id: number, name: string) =>
    act(async () => {
      const saved = await api.renameTemplate(restaurantId, id, name);
      return `Renamed to "${saved.name}".`;
    });

  const remove = (template: Template) =>
    act(async () => {
      await api.deleteTemplate(restaurantId, template.id);
      return `Deleted "${template.name}". Weeks made from it keep their shifts.`;
    });

  return (
    <div className="max-w-3xl">
      <PageHeading
        title="Templates"
        text="A template is a week of shifts you can start any empty week from. Save one from a finished week on the Schedule page."
      />

      {templates === null && !error && <p className="text-sm text-slate-500">Loading…</p>}

      {templates?.length === 0 && (
        <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center text-sm text-slate-600">
          <p className="font-medium text-slate-800">No templates yet</p>
          <p className="mt-1">
            Set up a week on the Schedule page, then click <b>Save week as template</b>.
          </p>
        </div>
      )}

      {templates && templates.length > 0 && (
        <ul className={`${card} divide-y divide-slate-100 p-0`}>
          {templates.map((template) => (
            <li key={template.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
              {renaming?.id === template.id ? (
                <form
                  className="flex grow flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    rename(template.id, renaming.name);
                  }}
                >
                  <input
                    className={`${input} max-w-xs`}
                    value={renaming.name}
                    autoFocus
                    aria-label="Template name"
                    onChange={(e) => setRenaming({ id: template.id, name: e.target.value })}
                  />
                  <button className={primary} type="submit">
                    Save
                  </button>
                  <button className={secondary} type="button" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="min-w-0 grow">
                  <p className="font-medium text-slate-900">{template.name}</p>
                  <p className="text-sm text-slate-500">
                    {shiftCount(template.shift_count)} · saved {formatDate(template.created_at.slice(0, 10))}
                  </p>
                </div>
              )}

              {renaming?.id !== template.id && deleting !== template.id && (
                <div className="flex flex-wrap gap-2">
                  <button className={primary} onClick={() => onUse(template)}>
                    Use for week of {formatDate(week)}
                  </button>
                  <button
                    className={secondary}
                    onClick={() => {
                      setDeleting(null);
                      setRenaming({ id: template.id, name: template.name });
                    }}
                  >
                    Rename
                  </button>
                  <button className={danger} onClick={() => setDeleting(template.id)}>
                    Delete
                  </button>
                </div>
              )}

              {deleting === template.id && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-slate-700">Delete &quot;{template.name}&quot;?</span>
                  <button className={danger} onClick={() => remove(template)}>
                    Yes, delete
                  </button>
                  <button className={secondary} onClick={() => setDeleting(null)}>
                    Keep it
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Message error={error} ok={ok} />
      {templates && templates.length > 0 && (
        <p className="mt-4 text-xs text-slate-500">
          &quot;Use&quot; adds the template&apos;s shifts to the week shown at the top, if that week
          has no shifts yet. Change the week with the arrows.
        </p>
      )}
    </div>
  );
}
