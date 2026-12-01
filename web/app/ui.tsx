// Small shared pieces for the settings-style pages.

export const card = "rounded-xl border border-slate-200 bg-white p-5";
export const input =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100";
/** The same, sized to its content: for inputs inside a row. */
export const field = input.replace("w-full ", "");
export const primary =
  "rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50";
export const secondary =
  "rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
export const danger =
  "rounded-lg border border-red-300 bg-white px-3.5 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50";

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
