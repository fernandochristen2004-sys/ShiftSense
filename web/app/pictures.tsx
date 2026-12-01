"use client";

import { useRef, useState } from "react";

import { ApiError } from "@/lib/api";

import { secondary } from "./ui";

/** A round photo, or the person's first letter when there's no photo. */
export function Avatar({
  name,
  src,
  size = 32,
}: {
  name: string;
  src: string | null;
  size?: number;
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  if (src) {
    // A plain img: the picture comes through the API proxy with the login cookie.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" style={style} className="shrink-0 rounded-full object-cover" />;
  }
  return (
    <span
      aria-hidden="true"
      style={style}
      className="flex shrink-0 items-center justify-center rounded-full bg-indigo-50 font-semibold text-indigo-800"
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/** A restaurant's logo, or a placeholder tile when it has none. */
export function Logo({ src, size = 32 }: { src: string | null; size?: number }) {
  const style = { width: size, height: size };
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" style={style} className="shrink-0 rounded-lg object-contain" />;
  }
  return (
    <span
      aria-hidden="true"
      style={style}
      className="flex shrink-0 items-center justify-center rounded-lg border border-emerald-100 bg-emerald-50 text-emerald-700"
    >
      <svg viewBox="0 0 24 24" width={size * 0.55} height={size * 0.55} fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15" />
        <path d="M5 19l8-8" />
      </svg>
    </span>
  );
}

const LONGEST_SIDE = 1024;

/**
 * Make a phone photo small before sending it: at most 1024 px on its longest
 * side, upright. The server shrinks it again; this just keeps uploads quick.
 * If the browser can't read the file, it's sent as it is and the server says why.
 */
export async function downsize(file: File, keepTransparency: boolean): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const type = keepTransparency ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
    return blob ?? file;
  } catch {
    return file;
  }
}

/**
 * A picture with Upload and Remove buttons.
 * `upload` and `remove` save straight away; `onChange` gets the new version.
 */
export function PictureField({
  label,
  preview,
  hasPicture,
  keepTransparency = false,
  upload,
  remove,
  onChange,
}: {
  label: string;
  preview: React.ReactNode;
  hasPicture: boolean;
  keepTransparency?: boolean;
  upload: (picture: Blob) => Promise<{ version: string }>;
  remove: () => Promise<void>;
  onChange: (version: string | null) => void;
}) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-4">
      {preview}
      <div className="flex flex-col items-start gap-1.5">
        <span className="text-sm font-medium text-slate-800">{label}</span>
        <div className="flex items-center gap-2">
          <button type="button" className={secondary} disabled={busy}
            onClick={() => pick.current?.click()}>
            {busy ? "Saving…" : hasPicture ? "Change" : "Upload"}
          </button>
          {hasPicture && (
            <button type="button" disabled={busy}
              className="text-sm text-red-700 hover:underline disabled:opacity-50"
              onClick={() => run(async () => (await remove(), null))}>
              Remove
            </button>
          )}
        </div>
        {error ? (
          <span className="text-xs text-red-700" role="alert">{error}</span>
        ) : (
          <span className="text-xs text-slate-500">JPG or PNG, up to 10 MB.</span>
        )}
        <input
          ref={pick}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = ""; // so the same file can be picked again
            if (file) run(async () => (await upload(await downsize(file, keepTransparency))).version);
          }}
        />
      </div>
    </div>
  );
}
