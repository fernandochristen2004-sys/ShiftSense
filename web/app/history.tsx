"use client";

import { useEffect, useState } from "react";

import { api, ApiError, type ScheduleSummary } from "@/lib/api";
import { formatDate } from "@/lib/dates";

import { card, Message, PageHeading, secondary } from "./ui";

const STATUS: Record<ScheduleSummary["status"], { text: string; style: string }> = {
  published: { text: "Published", style: "bg-emerald-100 text-emerald-800" },
  draft: { text: "Draft", style: "bg-amber-100 text-amber-800" },
  archived: { text: "Replaced", style: "bg-slate-100 text-slate-600" },
};

/** Every saved version of the week shown at the top, newest first. */
export function HistoryPage({
  restaurantId,
  week,
  onOpenWeek,
}: {
  restaurantId: number;
  week: string;
  onOpenWeek: () => void;
}) {
  const [found, setFound] = useState<{ week: string; versions: ScheduleSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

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
  }, [restaurantId, week]);

  const versions = found?.week === week ? found.versions : null;

  return (
    <div className="max-w-3xl">
      <PageHeading
        title="History"
        text={`Every version of the week of ${formatDate(week)}, newest first: drafts, the published schedule and the ones it replaced. Change the week with the arrows at the top.`}
      />

      {versions === null && !error && <p className="text-sm text-slate-500">Loading…</p>}

      {versions?.length === 0 && (
        <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center text-sm text-slate-600">
          <p className="font-medium text-slate-800">No schedule for this week yet</p>
          <p className="mt-1">Versions appear here once you create a schedule for the week.</p>
        </div>
      )}

      {versions && versions.length > 0 && (
        <ol className={`${card} divide-y divide-slate-100 p-0`}>
          {versions.map((version) => {
            const status = STATUS[version.status];
            const empty = version.shortages.reduce((sum, s) => sum + s.missing, 0);
            return (
              <li key={version.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <div className="min-w-0 grow">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                    Version {version.revision_number}
                    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${status.style}`}>
                      {status.text}
                    </span>
                  </p>
                  <p className="mt-0.5 text-sm text-slate-600">
                    {kind(version)} · {when(version.created_at)}
                  </p>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {empty === 0
                      ? "Every seat filled"
                      : `${empty} empty seat${empty === 1 ? "" : "s"}`}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <Message error={error} />
      {versions && versions.length > 0 && (
        <button className={`${secondary} mt-4`} onClick={onOpenWeek}>
          Open this week on the Schedule page
        </button>
      )}
    </div>
  );
}

function kind(version: ScheduleSummary): string {
  if (version.solver_status === "FROM_UPLOAD") return "From an uploaded file";
  if (version.based_on_id !== null && version.assignment_changes !== null) {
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
