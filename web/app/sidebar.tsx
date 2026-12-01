"use client";

import { useEffect, useRef, useState } from "react";

import { pictureUrl, type Restaurant, type User } from "@/lib/api";

import { Avatar, Logo } from "./pictures";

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
const BOTTOM: Page[] = ["settings", "help"];

/** Small outline icons, one per page (24×24, drawn with the text colour). */
function Icon({ name }: { name: Page | "fold" | "unfold" | "menu" }) {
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
    fold: <path d="M15 6l-6 6 6 6" />,
    unfold: <path d="M9 6l6 6-6 6" />,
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

function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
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
  restaurant,
  onPage,
  mobileOpen,
  onMobileClose,
}: {
  page: Page;
  restaurant: Restaurant | null;
  onPage: (page: Page) => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}) {
  const [collapsed, setCollapsed] = useCollapsed();

  function item(name: Page, small: boolean) {
    const on = page === name;
    return (
      <button
        key={name}
        onClick={() => {
          onPage(name);
          onMobileClose();
        }}
        title={small ? PAGE_TITLES[name] : undefined}
        aria-current={on ? "page" : undefined}
        className={`flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm ${
          on
            ? "bg-slate-200/70 font-medium text-slate-900"
            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <Icon name={name} />
        {!small && <span>{PAGE_TITLES[name]}</span>}
      </button>
    );
  }

  function panel(small: boolean, mobile: boolean) {
    return (
      <nav
        aria-label="Main"
        className={`flex h-full flex-col gap-1 border-r border-slate-200 bg-white p-2 ${
          small ? "w-14" : "w-56"
        }`}
      >
        <div className="mb-2 flex items-center gap-2 px-1 py-1">
          {restaurant?.logo_version ? (
            <Logo src={pictureUrl.logo(restaurant.id, restaurant.logo_version)} size={32} />
          ) : (
            <div
              className="flex h-8 w-8 flex-none items-center justify-center rounded-md bg-orange-100 text-xs font-semibold text-orange-800"
              aria-hidden="true"
            >
              {restaurant ? initials(restaurant.name) : "SS"}
            </div>
          )}
          {!small && (
            <div className="min-w-0 grow">
              <p className="truncate text-sm font-semibold text-slate-900">
                {restaurant?.name ?? "ShiftSense"}
              </p>
              <p className="truncate text-xs text-slate-500">ShiftSense</p>
            </div>
          )}
          {!small && (
            <button
              onClick={mobile ? onMobileClose : () => setCollapsed(true)}
              className="rounded p-1 text-slate-500 hover:bg-slate-100"
              aria-label={mobile ? "Close menu" : "Collapse sidebar"}
            >
              <Icon name="fold" />
            </button>
          )}
        </div>
        {small && (
          <button
            onClick={() => setCollapsed(false)}
            className="mb-1 flex items-center justify-center rounded-md p-2 text-slate-500 hover:bg-slate-100"
            aria-label="Expand sidebar"
            title="Expand"
          >
            <Icon name="unfold" />
          </button>
        )}
        {MAIN.map((name) => item(name, small))}
        <div className="grow" />
        {BOTTOM.map((name) => item(name, small))}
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
            className="absolute inset-0 bg-slate-900/30"
            onClick={onMobileClose}
            aria-label="Close menu"
          />
          <div className="relative h-full w-56">{panel(false, true)}</div>
        </div>
      )}
    </>
  );
}

export function MenuButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-600 md:hidden"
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

  const letter = user.is_guest ? "G" : (user.email ?? "?").slice(0, 1).toUpperCase();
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
            <p className="font-medium text-slate-900">{user.is_guest ? "Guest" : "Signed in as"}</p>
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
