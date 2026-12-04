"use client";

import { useEffect, useState } from "react";

import { api, ApiError, type ScheduleSummary } from "@/lib/api";
import { formatDate, spots } from "@/lib/dates";

import { danger, Message, secondary } from "./ui";

const STATUS: Record<ScheduleSummary["status"], { text: string; style: string }> = {
  published: { text: "Published", style: "bg-emerald-50 text-emerald-700" },
  draft: { text: "Draft", style: "bg-brand-50 text-brand-700" },
  archived: { text: "Replaced", style: "bg-slate-100 text-slate-600" },
};

/** Every saved version of the week shown at the top, newest first. */
export function HistoryPage({
  restaurantId,
  week,
  onOpenWeek,
  onView,
}: {
  restaurantId: number;
  week: string;
  onOpenWeek: () => void;
  onView: (scheduleId: number) => void; // open an old version on the Schedule page
}) {
  const [found, setFound] = useState<{ week: string; versions: ScheduleSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<number | "all" | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .schedules(restaurantId, week)
      .then((versions) => {
        if (cancelled) return;
        setError(null);
        setFound({ week, versions });
      })
      .catch((e: ApiError) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [restaurantId, week, reloads]);

  const versions = found?.week === week ? found.versions : null;
  const old = versions?.filter((v) => v.status !== "published") ?? [];

  async function remove(target: number | "all") {
    setBusy(true);
    setError(null);
    try {
      if (target === "all") await api.deleteWeekHistory(restaurantId, week);
      else await api.deleteVersion(restaurantId, target);
      setAsking(null);
      setReloads((n) => n + 1);
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <p className="grow text-sm text-slate-600">
          Every version of the week of {formatDate(week)}, newest first. Click one to see it.
        </p>
        {old.length > 0 && asking !== "all" && (
          <button className={danger} onClick={() => setAsking("all")}>
            Delete history
          </button>
        )}
      </div>

      {asking === "all" && old.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <span className="min-w-60 grow">
            <b>
              Delete {old.length} old version{old.length === 1 ? "" : "s"} of this week?
            </b>{" "}
            The published schedule stays. This can&apos;t be undone.
          </span>
          <button className={secondary} onClick={() => setAsking(null)} disabled={busy}>
            Keep
          </button>
          <button className={deleteButton} onClick={() => remove("all")} disabled={busy}>
            {busy ? "Deleting…" : `Delete ${old.length}`}
          </button>
        </div>
      )}

      {versions === null && !error && <p className="text-sm text-slate-500">Loading…</p>}

      {versions?.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-600">
          <p className="font-medium text-slate-800">No versions yet</p>
        </div>
      )}

      {versions && versions.length > 0 && (
        <ol className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {versions.map((version) => {
            const status = STATUS[version.status];
            const empty = version.shortages.reduce((sum, s) => sum + s.missing, 0);
            const confirming = asking === version.id;
            return (
              <li
                key={version.id}
                className={`flex flex-wrap items-center gap-3 px-5 py-4 ${confirming ? "bg-red-50" : ""}`}
              >
                <button
                  className="group min-w-0 grow text-left"
                  onClick={() => (version.status === "published" ? onOpenWeek() : onView(version.id))}
                  title={version.status === "published" ? "Open the live schedule" : "See this version"}
                >
                  <span className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                    <span className="group-hover:underline">Version {version.revision_number}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${status.style}`}>
                      {status.text}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[13px] text-slate-600">
                    {kind(version)} · {when(version.created_at)}
                  </span>
                </button>
                {confirming ? (
                  <>
                    <span className="text-[13px] font-semibold text-red-700">
                      Delete version {version.revision_number}?
                    </span>
                    <button className={secondary} onClick={() => setAsking(null)} disabled={busy}>
                      Keep
                    </button>
                    <button
                      className={deleteButton}
                      onClick={() => remove(version.id)}
                      disabled={busy}
                    >
                      {busy ? "Deleting…" : "Delete"}
                    </button>
                  </>
                ) : (
                  <>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        empty === 0 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {empty === 0 ? "Every spot filled" : spots(empty)}
                    </span>
                    <button
                      className="text-[13px] font-semibold text-brand-700 hover:underline"
                      onClick={() => (version.status === "published" ? onOpenWeek() : onView(version.id))}
                    >
                      View ›
                    </button>
                    {version.status === "published" ? (
                      <span
                        className="w-8 text-center text-[11px] text-slate-400"
                        title="The schedule your team sees can't be deleted"
                      >
                        live
                      </span>
                    ) : (
                      <button
                        className="flex h-8 w-8 items-center justify-center rounded-md text-xl text-slate-400 hover:bg-red-50 hover:text-red-700"
                        aria-label={`Delete version ${version.revision_number}`}
                        title="Delete this version"
                        onClick={() => setAsking(version.id)}
                      >
                        ×
                      </button>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {versions && old.length === 0 && versions.length > 0 && (
        <p className="mt-3 text-[13px] text-slate-500">Only the published schedule is left.</p>
      )}

      <Message error={error} />
    </div>
  );
}

const deleteButton =
  "rounded-lg bg-red-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50";

function kind(version: ScheduleSummary): string {
  if (version.restored_from) return `Brought back version ${version.restored_from}`;
  if (version.solver_status === "FROM_UPLOAD") return "From an uploaded file";
  if (version.assignment_changes !== null) {
    const n = version.assignment_changes;
    return `Changes after a call-out (${n} change${n === 1 ? "" : "s"})`;
  }
  if (version.based_on_id !== null) return "Updated week";
  return "Built by ShiftSense";
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}
