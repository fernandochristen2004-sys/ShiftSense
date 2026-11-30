// Small shared pieces for the settings-style pages.

export const card = "rounded-lg border border-slate-200 bg-white p-5";
export const input = "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5";
export const primary =
  "rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50";
export const secondary =
  "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50";
export const danger =
  "rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50";

/** A page's one-line explanation. The page's name is already the big heading at the top. */
export function PageHeading({ text }: { title?: string; text?: string }) {
  if (!text) return null;
  return <p className="mb-5 max-w-3xl text-sm text-slate-600">{text}</p>;
}

/** A short success or error line under a form. */
export function Message({ error, ok }: { error?: string | null; ok?: string | null }) {
  if (error) return <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>;
  if (ok) return <p className="mt-3 text-sm text-emerald-700" role="status">{ok}</p>;
  return null;
}
