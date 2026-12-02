"use client";

import { useEffect, useRef, useState } from "react";

import { pictureUrl, type Restaurant, type User } from "@/lib/api";

import { Avatar } from "./pictures";

export type Page =
  | "schedule"
  | "team"
  | "rules"
  | "templates"
  | "history"
  | "settings"
  | "account"
  | "help";

export const PAGE_TITLES: Record<Page, string> = {
  schedule: "Schedule",
  team: "Team",
  rules: "Rules",
  templates: "Templates",
  history: "History",
  settings: "Settings",
  account: "My account",
  help: "Help",
};

const MAIN: Page[] = ["schedule", "team", "rules", "templates", "history"];

/** Small outline icons, one per page (24×24, drawn with the text colour). */
function Icon({ name }: { name: Page | "fold" | "unfold" | "menu" | "close" }) {
  const paths: Record<string, React.ReactNode> = {
    schedule: (
      <>
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M4 10h16M9 3v4M15 3v4" />
      </>
    ),
    team: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20a6 6 0 0 1 12 0M16 4.5a3 3 0 0 1 0 6M18 20a6 6 0 0 0-2.5-4.9" />
      </>
    ),
    rules: <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4" />,
    templates: (
      <>
        <rect x="4" y="4" width="16" height="6" rx="1.5" />
        <rect x="4" y="13" width="7" height="7" rx="1.5" />
        <path d="M14 14h6M14 18h6" />
      </>
    ),
    history: (
      <>
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5M12 7v5l3 2" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
      </>
    ),
    help: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h0" />
      </>
    ),
    account: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </>
    ),
    fold: <path d="M11 6l-6 6 6 6M19 6l-6 6 6 6" />,
    unfold: <path d="M13 6l6 6-6 6M5 6l6 6-6 6" />,
    close: <path d="M6 6l12 12M18 6L6 18" />,
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5 flex-none"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

/** The ShiftSense mark: an orange grid, one spot filled and moving up. */
export function ShiftSenseMark({ size = 32 }: { size?: number }) {
  const cells = [
    [24, 26], [50, 26], [76, 26], [24, 52], [50, 52], [24, 78], [50, 78],
  ];
  return (
    <svg viewBox="6 6 108 108" width={size} height={size} className="flex-none" aria-hidden="true">
      <rect x="6" y="6" width="108" height="108" rx="26" fill="#F26A2E" />
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="20" height="20" rx="5" fill="#fff" fillOpacity=".38" />
      ))}
      <rect x="76" y="52" width="20" height="20" rx="5" fill="#fff" />
      <rect x="76" y="78" width="20" height="20" rx="5" fill="#141414" />
      <path d="M86 93V84" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <polygon points="86,80 81,86 91,86" fill="#fff" />
    </svg>
  );
}

/** Remembered between visits, in this browser only (storage can be unavailable). */
function useCollapsed(): [boolean, (value: boolean) => void] {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      // Read after the first render so server and browser render the same thing.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(localStorage.getItem("shiftsense.sidebar") === "small");
    } catch {
      // private mode or blocked storage: start open
    }
  }, []);
  function update(value: boolean) {
    setCollapsed(value);
    try {
      localStorage.setItem("shiftsense.sidebar", value ? "small" : "open");
    } catch {
      // not remembered, that's all
    }
  }
  return [collapsed, update];
}

export function Sidebar({
  page,
  onPage,
  mobileOpen,
  onMobileClose,
}: {
  page: Page;
  onPage: (page: Page) => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}) {
  const [collapsed, setCollapsed] = useCollapsed();

  function go(name: Page) {
    onPage(name);
    onMobileClose();
  }

  function item(name: Page, small: boolean, label = PAGE_TITLES[name]) {
    const on = page === name || (name === "settings" && page === "account");
    return (
      <button
        key={name}
        onClick={() => go(name === "settings" ? "account" : name)}
        title={small ? label : undefined}
        aria-current={on ? "page" : undefined}
        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${
          small ? "justify-center" : ""
        } ${
          on
            ? "bg-brand-50 font-semibold text-brand-700"
            : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <span className={on ? "text-brand-600" : "text-slate-500"}>
          <Icon name={name} />
        </span>
        {!small && <span>{label}</span>}
      </button>
    );
  }

  /** My account and Restaurant, under Settings. */
  function subItem(name: Page, label: string) {
    const on = page === name;
    return (
      <button
        key={`sub-${name}`}
        onClick={() => go(name)}
        aria-current={on ? "page" : undefined}
        className={`flex w-full items-center gap-2.5 rounded-lg py-1.5 pl-10 pr-3 text-left text-[13px] ${
          on ? "bg-brand-50/60 font-semibold text-brand-700" : "text-slate-600 hover:bg-slate-100"
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 rounded-full ${on ? "bg-brand-600" : "bg-slate-300"}`}
        />
        {label}
      </button>
    );
  }

  function panel(small: boolean, mobile: boolean) {
    return (
      <nav
        aria-label="Main"
        className={`flex h-full flex-col gap-1 border-r border-slate-200 bg-white px-3 py-4 ${
          small ? "w-[76px]" : "w-60"
        }`}
      >
        <div
          className={`mb-4 flex items-center gap-2.5 px-1 ${small ? "flex-col" : ""}`}
        >
          <ShiftSenseMark size={32} />
          {!small && (
            <span className="grow text-lg tracking-tight text-[#141414]">
              <b className="font-bold">Shift</b>Sense
            </span>
          )}
          <button
            onClick={mobile ? onMobileClose : () => setCollapsed(!small)}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label={mobile ? "Close menu" : small ? "Expand sidebar" : "Collapse sidebar"}
            title={mobile ? undefined : small ? "Expand" : "Collapse"}
          >
            <Icon name={mobile ? "close" : small ? "unfold" : "fold"} />
          </button>
        </div>
        {MAIN.map((name) => item(name, small))}
        <div className="grow" />
        {item("settings", small)}
        {!small && subItem("account", "My account")}
        {!small && subItem("settings", "Restaurant")}
        {item("help", small)}
      </nav>
    );
  }

  return (
    <>
      {/* Desktop: always there, open or narrow */}
      <div className="sticky top-0 hidden h-screen flex-none md:block">{panel(collapsed, false)}</div>

      {/* Phone: slides over the page from the menu button */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            className="absolute inset-0 bg-slate-900/45"
            onClick={onMobileClose}
            aria-label="Close menu"
          />
          <div className="relative h-full w-72 shadow-xl">{panel(false, true)}</div>
        </div>
      )}
    </>
  );
}

export function MenuButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-100 md:hidden"
      aria-label="Open menu"
    >
      <Icon name="menu" />
    </button>
  );
}

/** The round initial at the top right: hover (or tap) for your account and logging out. */
export function AccountMenu({
  user,
  mine,
  inDemo,
  pages,
  onPage,
  onOpenDemo,
  onLeaveDemo,
  onSignUp,
  onLogOut,
}: {
  user: User;
  mine: Restaurant | null;
  inDemo: boolean;
  pages: boolean; // false while setting up: there's no restaurant to show pages for
  onPage: (page: Page) => void;
  onOpenDemo: () => void;
  onLeaveDemo: () => void;
  onSignUp: () => void;
  onLogOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    function away(event: MouseEvent) {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  // Hover opens it; a short delay before closing lets the pointer cross the gap.
  function enter() {
    if (closing.current) clearTimeout(closing.current);
    setOpen(true);
  }
  function leave() {
    closing.current = setTimeout(() => setOpen(false), 200);
  }

  const letter = user.is_guest ? "G" : (user.name ?? user.email ?? "?").slice(0, 1).toUpperCase();
  const entry = "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-slate-100";

  function choose(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div className="relative" ref={box} onMouseEnter={enter} onMouseLeave={leave}>
      <button
        onClick={() => setOpen(!open)}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-100 text-sm font-semibold text-sky-800 ring-offset-2 hover:ring-2 hover:ring-sky-300"
        aria-label="Your account"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        {user.photo_version ? <Avatar name={letter} src={pictureUrl.me(user.photo_version)} size={36} /> : letter}
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-11 z-30 w-64 rounded-xl border border-slate-200 bg-white p-1.5 text-sm shadow-lg"
        >
          <div className="mb-1 border-b border-slate-200 px-2.5 pb-2 pt-1.5">
            <p className="font-medium text-slate-900">{user.is_guest ? "Guest" : (user.name ?? "Signed in as")}</p>
            <p className="truncate text-xs text-slate-500">
              {user.is_guest ? "Sign up to keep your work" : user.email}
            </p>
          </div>
          {pages && (
            <>
              <button role="menuitem" className={entry} onClick={() => choose(() => onPage("account"))}>
                <Icon name="account" />
                My account
              </button>
              <button role="menuitem" className={entry} onClick={() => choose(() => onPage("settings"))}>
                <Icon name="settings" />
                Restaurant settings
              </button>
            </>
          )}
          {!inDemo && mine && (
            <button role="menuitem" className={entry} onClick={() => choose(onOpenDemo)}>
              <Icon name="templates" />
              Try the demo
            </button>
          )}
          {inDemo && !user.is_guest && (
            <button role="menuitem" className={entry} onClick={() => choose(onLeaveDemo)}>
              <Icon name="fold" />
              {mine ? `Back to ${mine.name}` : "Back to setup"}
            </button>
          )}
          {user.is_guest && (
            <button role="menuitem" className={entry} onClick={() => choose(onSignUp)}>
              <Icon name="account" />
              Sign up
            </button>
          )}
          <div className="my-1 border-t border-slate-200" />
          <button role="menuitem" className={entry} onClick={() => choose(onLogOut)}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor"
              strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" />
            </svg>
            {user.is_guest ? "Leave" : "Log out"}
          </button>
        </div>
      )}
    </div>
  );
}
