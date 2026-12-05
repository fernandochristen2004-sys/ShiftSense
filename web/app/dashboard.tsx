"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import {
  api,
  ApiError,
  type Assignment,
  type Blocker,
  type Callout,
  type Employee,
  type CalloutRisk,
  type Candidate,
  type Explanation,
  type Lock,
  type OptionsReport,
  pictureUrl,
  type RepairOption,
  type Restaurant,
  type RiskReport,
  type SavedImport,
  type Change,
  type Schedule,
  type Shift,
  type Template,
  type Unplaced,
  type User,
  serverDown,
} from "@/lib/api";
import { addDays, formatDate, formatDay, shiftCount, showTime, spots, thisMonday } from "@/lib/dates";

import { AccountPage } from "./account";
import { AuthScreen } from "./auth";
import { Checklist, EmptyWeek, SaveTemplate } from "./getting-started";
import { SetupScreen, type Start } from "./setup";
import { ImportPanel } from "./import";
import { HelpPage } from "./help";
import { Landing } from "./landing";
import { HistoryPage } from "./history";
import { RulesPage } from "./rules";
import { SettingsPage } from "./settings";
import { ShiftEditor } from "./shift-editor";
import { Avatar, Logo } from "./pictures";
import { primary, secondary } from "./ui";
import { AccountMenu, MenuButton, PAGE_TITLES, type Page, ShiftSenseMark, Sidebar } from "./sidebar";
import { StaffPage } from "./staff";
import { TemplatesPage } from "./templates";

// The demo restaurant's week. Later this will default to the current week.
const DEMO_WEEK = "2026-11-23";

type WeekData = {
  shifts: Shift[];
  schedule: Schedule | null;
  callouts: Callout[];
  staffCount: number;
  lastWeekShifts: number;
  templates: Template[];
  locks: Lock[];
};

/** Someone the manager clicked, before confirming the call-out. */
type Selection = { assignment: Assignment; shift: Shift };

/** A repair waiting for the manager's approval. */
type Proposal = { calledOut: Selection; report: OptionsReport; selected: number };

/** What the grid shows while a repair is being considered. */
type Preview = { draft: Schedule };

/** A whole-week update (or a first schedule) waiting for approval. */
type Update = { draft: Schedule; first: boolean; upload?: Upload; restored?: number };

/** A draft made from an uploaded schedule: its file, and who couldn't be placed and why. */
type Upload = {
  restaurantId: number;
  week: string;
  file: string;
  unplaced: Unplaced[];
  fromFile: Assignment[]; // who was placed from the file, to tell who Fill added
  stuck?: boolean; // Fill found nobody for the open spots; offer it again after staff changes
};

/** The shift form: adding one, or editing one. */
type Editing = { shift?: Shift };

/** Call-out risk per assignment, keyed by `${shift_id}-${employee_id}`. */
type RiskLookup = Map<string, CalloutRisk>;

/** The whole app. `start="login"` (the /login page) opens on the login box instead of the landing page. */
export function Dashboard({ start }: { start?: "login" } = {}) {
  const router = useRouter();
  // Which page the sidebar has open.
  const [tab, setTab] = useState<Page>("schedule");
  const [menuOpen, setMenuOpen] = useState(false); // the sidebar, on a phone
  const [highlight, setHighlight] = useState<number | null>(null); // a shift "Show" points at
  const [teamHint, setTeamHint] = useState<string | null>(null); // from the Rules page's links
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = checking
  const [signingUp, setSigningUp] = useState(false); // a guest choosing to sign up
  // A visitor on the landing page: null = the landing page, else the login box.
  const [authMode, setAuthMode] = useState<"login" | "signup" | null>(start ?? null);
  const [startingDemo, setStartingDemo] = useState(false);
  // Still checking who's logged in after a moment (the free server is waking up):
  // show the landing page meanwhile instead of a blank "Loading…".
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 1200);
    return () => clearTimeout(timer);
  }, []);
  // A manager has one restaurant ("mine"); the demo bistro is a separate place to try things.
  const [mine, setMine] = useState<Restaurant | null>(null);
  const [demo, setDemo] = useState<Restaurant | null>(null); // set while in the demo
  const [restaurantId, setRestaurantId] = useState<number | null>(null);
  const [week, setWeek] = useState(DEMO_WEEK);
  const [data, setData] = useState<WeekData | null>(null);
  const [reloads, setReloads] = useState(0);

  const [selection, setSelection] = useState<Selection | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [update, setUpdate] = useState<Update | null>(null);
  const [viewing, setViewing] = useState<Schedule | null>(null); // an old version, read only
  const [editing, setEditing] = useState<Editing | null>(null);
  // The photo/PDF import panel, open for this week (null = closed). It belongs to that week:
  // hidden on other weeks and on the Staff tab, back as it was on return.
  const [importing, setImporting] = useState<string | null>(null);
  // An uploaded schedule's draft waiting to be published. Kept while visiting the Staff
  // tab (to set a new person's hours, say) and shown again on coming back.
  const [pendingUpload, setPendingUpload] = useState<{ draftId: number; upload: Upload } | null>(
    null,
  );
  const [risk, setRisk] = useState<RiskReport | null>(null);
  // An explanation on screen: why a repair failed, or why a red name is red.
  const [why, setWhy] = useState<{
    explanation: Explanation;
    title: string;
    callOut?: Selection;
  } | null>(null);
  const [setup, setSetup] = useState(false); // the "Set up your restaurant" screen
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Who's logged in? Nobody: the login screen. If the server doesn't answer
  // (the free host sleeps when idle and takes up to a minute to wake), keep
  // asking instead of showing the login screen to someone who is logged in.
  const [waking, setWaking] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    async function ask() {
      while (!cancelled) {
        try {
          const me = await api.me();
          if (!cancelled) {
            setWaking(false);
            setUser(me);
          }
          return;
        } catch (e) {
          const err = e as ApiError;
          if (cancelled) return;
          if (!serverDown(err) || Date.now() - startedAt > 120_000) {
            setWaking(false);
            setUser(null);
            if (err.status !== 401) setError(err.message);
            return;
          }
          setWaking(true);
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
    }
    ask();
    return () => {
      cancelled = true;
    };
  }, []);

  // Once logged in, open on your restaurant: the newest one that isn't a demo.
  // None yet: setup (a guest goes straight to their demo instead).
  const userId = user?.id;
  const isGuest = user?.is_guest ?? false;
  useEffect(() => {
    if (userId === undefined) return;
    api
      .restaurants()
      .then((list) => {
        const own = list.filter((r) => !r.is_demo).at(-1) ?? null;
        setMine(own);
        if (own) {
          setRestaurantId(own.id);
          setWeek(thisMonday());
        } else if (isGuest) {
          openDemo(false);
        } else {
          setSetup(true);
        }
      })
      .catch(handleError);
    // openDemo and handleError only use setters; re-running for them isn't wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isGuest]);

  // Load the week's shifts and published schedule when the selection changes,
  // and again on coming back to the schedule (staff may have changed meanwhile).
  useEffect(() => {
    if (restaurantId === null || tab !== "schedule") return;
    let cancelled = false;

    Promise.all([
      api.shifts(restaurantId, week),
      api.published(restaurantId, week).catch((e: ApiError) => {
        if (e.code === "not_found") return null; // nothing published yet
        throw e;
      }),
      api.callouts(restaurantId, week),
      api.employees(restaurantId),
      api.shifts(restaurantId, addDays(week, -7)),
      api.templates(restaurantId),
      api.locks(restaurantId, week),
    ])
      .then(([shifts, schedule, callouts, staff, lastWeek, templates, locks]) => {
        if (!cancelled) {
          setData({
            shifts,
            schedule,
            callouts,
            staffCount: staff.length,
            lastWeekShifts: lastWeek.length,
            templates,
            locks,
          });
        }
      })
      .catch((e: ApiError) => !cancelled && handleError(e));

    return () => {
      cancelled = true;
    };
  }, [restaurantId, week, reloads, tab]);

  useEffect(() => {
    if (!pendingUpload || update || !data || restaurantId === null) return;
    const { draftId, upload } = pendingUpload;
    if (upload.restaurantId !== restaurantId || upload.week !== week) return;
    api
      .schedule(restaurantId, draftId)
      .then((draft) => {
        if (draft.status === "draft") setUpdate({ draft, first: true, upload });
        else setPendingUpload(null);
      })
      .catch(() => setPendingUpload(null));
  }, [pendingUpload, update, data, restaurantId, week]);

  function changeView(update: () => void) {
    update();
    setSelection(null);
    setProposal(null);
    setUpdate(null);
    setViewing(null);
    setEditing(null);
    setImporting(null);
    setHighlight(null);
    setTeamHint(null);
    setSavingTemplate(false);
    setRisk(null);
    setWhy(null);
    setError(null);
    setNotice(null);
  }

  /** Schedule/Staff or another week: like any view change, but an open import stays open. */
  function keepImport(update: () => void) {
    const open = importing;
    changeView(update);
    if (open) setImporting(open);
  }

  function switchTab(name: Page) {
    keepImport(() => setTab(name));
  }

  /** From a rule clash: open that week on the Schedule page and outline the shift. */
  function showShift(weekStart: string, shiftId: number) {
    keepImport(() => {
      setTab("schedule");
      setWeek(weekStart);
    });
    setHighlight(shiftId);
  }

  /** Clicking a name: red names explain first, others go straight to call-out. */
  function selectPerson(next: Selection) {
    const personRisk = risk?.risks.find(
      (r) => r.shift_id === next.shift.id && r.employee_id === next.assignment.employee_id,
    );
    if (personRisk?.level === "no_fix" && personRisk.why) {
      setSelection(null);
      setWhy({
        explanation: personRisk.why,
        title: "No cover if they call out",
        callOut: next,
      });
    } else {
      setWhy(null);
      setSelection(next);
    }
  }

  /** Simulate a call-out for every assignment and mark the risky ones. */
  /** From History: show an old version on the Schedule page, read only. */
  async function viewVersion(scheduleId: number) {
    if (restaurantId === null) return;
    switchTab("schedule");
    setBusy("Opening the old version…");
    try {
      setViewing(await api.schedule(restaurantId, scheduleId));
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  /** "Make this live again": a draft of the old version to review and publish. */
  async function restoreViewed() {
    if (!viewing || restaurantId === null) return;
    const number = viewing.revision_number;
    setBusy(`Bringing back version ${number}…`);
    setError(null);
    try {
      const result = await api.restoreVersion(restaurantId, viewing.id);
      if (result.schedule) {
        setViewing(null);
        setUpdate({ draft: result.schedule, first: false, restored: number });
      } else {
        setError(`Version ${number} can't come back: some spots can't be filled now.`);
      }
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  async function checkRisk() {
    if (restaurantId === null) return;
    setBusy("Checking every person… This takes up to a minute.");
    setError(null);
    setNotice(null);
    setWhy(null);
    try {
      setRisk(await api.risk(restaurantId, week));
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  /** Record the call-out, then ask the engine for the smallest repair. */
  async function callOut(restOfDay: boolean) {
    if (!selection || restaurantId === null) return;
    setBusy("Finding cover…");
    setError(null);
    setNotice(null);
    setRisk(null);
    setWhy(null);
    try {
      await api.callOut(restaurantId, {
        shift_id: selection.shift.id,
        employee_id: selection.assignment.employee_id,
        rest_of_day: restOfDay,
      });
      const report = await api.repairOptions(
        restaurantId,
        week,
        selection.shift.id,
        selection.assignment.employee_id,
      );
      // Only explain spots the best option really leaves open: a chain of moves
      // can still fill one that nobody could fill directly.
      const best = report.options[0];
      const gaps = report.why?.gaps.filter(
        (gap) =>
          !best ||
          best.shortages.some((s) => s.shift_id === gap.shift_id && s.role === gap.role),
      );
      if (report.why && gaps && gaps.length > 0) {
        setWhy({
          explanation: { ...report.why, gaps },
          title:
            report.options.length > 0
              ? "No one can fill this spot. It stays open."
              : "No cover found. Leave it open, or cancel the call-out.",
        });
      }
      if (report.options.length > 0) {
        setProposal({ calledOut: selection, report, selected: 0 });
      } else if (!report.why) {
        setError("No cover found. Leave it open, or cancel the call-out.");
      }
      setSelection(null);
      setReloads((n) => n + 1); // refresh the call-out list
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  async function cancelCallout(callout: Callout) {
    if (restaurantId === null) return;
    setBusy("Cancelling call-out…");
    setError(null);
    setNotice(null);
    try {
      await api.cancelCallout(restaurantId, callout.id);
      setProposal(null);
      setRisk(null);
      setWhy(null);
      setNotice("Call-out cancelled.");
      setReloads((n) => n + 1);
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  async function approve(acceptShortages: boolean) {
    if (!proposal || restaurantId === null) return;
    const option = proposal.report.options[proposal.selected];
    setBusy("Publishing…");
    setError(null);
    try {
      const saved = await api.repair(
        restaurantId,
        week,
        option.cover && {
          shift_id: proposal.report.shift_id,
          role: proposal.report.role,
          employee_id: option.cover.employee_id,
        },
      );
      if (!saved.schedule) {
        setError(
          "That option expired. Record the call-out again.",
        );
        setProposal(null);
        return;
      }
      const published = await api.publish(restaurantId, saved.schedule, acceptShortages);
      setProposal(null);
      setWhy(null);
      setNotice(`Version ${published.revision_number} is now live.`);
      setReloads((n) => n + 1);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "stale") {
        setError(`${err.message} The page has been reloaded.`);
        setProposal(null);
        setReloads((n) => n + 1);
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(null);
    }
  }

  /**
   * Bring the published week up to date with staff, availability and shift
   * changes (and any call-outs), or make the week's first schedule.
   */
  async function proposeUpdate() {
    if (restaurantId === null || !data) return;
    const first = data.schedule === null;
    setBusy(
      first ? "Building the week's schedule…" : "Checking the week against the latest changes…",
    );
    setError(null);
    setNotice(null);
    setRisk(null);
    setWhy(null);
    setEditing(null);
    try {
      const result = first
        ? await api.draft(restaurantId, week)
        : await api.repair(restaurantId, week);
      if (!result.schedule) {
        if (result.conflicts.length > 0) {
          setError(
            "Your locks can't all be kept: someone locked on can't work that shift now " +
              "(days off, max hours or another locked shift). Check People under Edit shift.",
          );
        } else if (result.blockers.length > 0) {
          setError(blockerMessage(result.blockers, data.shifts));
        } else if (result.explanation) {
          setWhy({
            explanation: result.explanation,
            title: "No schedule possible with the current call-outs",
          });
        } else {
          setError(
            "No schedule fits your rules. Lower a shift's minimum or give people more hours.",
          );
        }
        return;
      }
      if (!first && (result.schedule.changes ?? []).length === 0) {
        setNotice("Nothing to change: the published schedule already fits.");
        return;
      }
      setUpdate({ draft: result.schedule, first });
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  async function publishUpdate(acceptShortages: boolean) {
    if (!update || restaurantId === null) return;
    setBusy("Publishing…");
    setError(null);
    try {
      const published = await api.publish(restaurantId, update.draft, acceptShortages);
      setUpdate(null);
      setPendingUpload(null);
      setNotice(`Version ${published.revision_number} is now live.`);
      setReloads((n) => n + 1);
    } catch (e) {
      const err = e as ApiError;
      setError(err.code === "stale" ? `${err.message} The page has been reloaded.` : err.message);
      if (err.code === "stale") {
        setUpdate(null);
        setReloads((n) => n + 1);
      }
    } finally {
      setBusy(null);
    }
  }

  /** Run a week-building action, then reload and say what happened. */
  async function buildWeek(label: string, action: () => Promise<string>) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
      setSavingTemplate(false);
      setReloads((n) => n + 1);
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  /** After "Add to my week": the shifts are in; show the draft with the named people. */
  async function imported(saved: SavedImport, file: string) {
    setImporting(null);
    setError(null);
    const added: string[] = [];
    if (saved.staff_added.length > 0) added.push(saved.staff_added.join(", "));
    if (saved.roles_added.length > 0)
      added.push(
        `the role${saved.roles_added.length > 1 ? "s" : ""} ${saved.roles_added.join(", ")}`,
      );
    const also = added.length > 0 ? `, and added ${added.join(" and ")}` : "";
    const hours =
      saved.staff_added.length > 0
        ? " New staff can work any time. Set their days off on the Team page."
        : "";
    const tip = " Tip: save this week as a template.";
    setReloads((n) => n + 1);

    if (saved.schedule_id !== null && restaurantId !== null) {
      try {
        const draft = await api.schedule(restaurantId, saved.schedule_id);
        const upload: Upload = {
          restaurantId,
          week,
          file,
          unplaced: saved.unplaced,
          fromFile: draft.assignments,
        };
        setPendingUpload({ draftId: draft.id, upload });
        setUpdate({ draft, first: true, upload });
        setNotice(
          `Added ${shiftCount(saved.shifts.length)} from ${file}${also}. Check it, ` +
            `${saved.unplaced.length > 0 ? "fill any open spots, " : ""}then publish.${hours}${tip}`,
        );
      } catch (e) {
        setError((e as ApiError).message);
      }
      return;
    }
    setNotice(
      `Added ${shiftCount(saved.shifts.length)} from ${file}${also}. ` +
        (saved.not_saved ?? "Next: Create schedule.") +
        hours +
        tip,
    );
  }

  /** Fill an uploaded draft's open spots, keeping everyone placed from the file. */
  async function fillSeats() {
    if (!update || restaurantId === null) return;
    setBusy("Filling open spots…");
    setError(null);
    setNotice(null);
    try {
      const result = await api.fillDraft(restaurantId, update.draft.id);
      const stuck = (u: Update): Update => ({
        ...u,
        upload: u.upload && { ...u.upload, stuck: true },
      });
      if (!result.schedule) {
        setUpdate(stuck(update));
        return;
      }
      const filled = totalMissing(update.draft) - totalMissing(result.schedule);
      const next = filled > 0 ? { ...update, draft: result.schedule } : stuck(update);
      setUpdate(next);
      // Remembered for coming back from the Staff tab: Fill is offered again there.
      if (next.upload)
        setPendingUpload({ draftId: next.draft.id, upload: { ...next.upload, stuck: false } });
      if (filled > 0)
        setNotice(
          `Filled ${spots(filled)}. People from your file stayed in place.`,
        );
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  const copyLastWeek = () =>
    buildWeek("Copying last week's shifts…", async () => {
      const shifts = await api.copyShifts(restaurantId!, week, addDays(week, -7));
      return `Copied ${shiftCount(shifts.length)}. Next: Create schedule.`;
    });

  const addTemplateWeek = (template: Template) =>
    buildWeek(`Adding "${template.name}"…`, async () => {
      const shifts = await api.applyTemplate(restaurantId!, week, template.id);
      return `Added ${shiftCount(shifts.length)} from "${template.name}". Next: Create schedule.`;
    });

  const deleteTemplate = (template: Template) =>
    buildWeek("Deleting template…", async () => {
      await api.deleteTemplate(restaurantId!, template.id);
      return `"${template.name}" deleted. Past weeks keep their shifts.`;
    });

  const saveTemplate = (name: string) =>
    buildWeek("Saving template…", async () => {
      const template = await api.saveTemplate(restaurantId!, name, week);
      return `Template "${template.name}" saved.`;
    });

  function created(restaurant: Restaurant, start: Start) {
    if (start === "demo") {
      enterDemo(restaurant);
      return;
    }
    setMine(restaurant);
    changeView(() => {
      setDemo(null);
      setRestaurantId(restaurant.id);
      setWeek(thisMonday());
      setTab("schedule");
      setSetup(false);
    });
    if (start === "upload") setImporting(thisMonday()); // straight to the upload panel
  }

  function enterDemo(restaurant: Restaurant) {
    changeView(() => {
      setDemo(restaurant);
      setRestaurantId(restaurant.id);
      setWeek(DEMO_WEEK);
      setTab("schedule");
      setSetup(false);
    });
  }

  /** Errors from loading: a logged-out session goes back to the login screen. */
  function handleError(e: ApiError) {
    if (e.status === 401) setUser(null);
    else setError(e.message);
  }

  /** Forget everything about the last account. */
  function resetAll() {
    setMine(null);
    setDemo(null);
    setRestaurantId(null);
    setData(null);
    setSetup(false);
    setSigningUp(false);
    setTab("schedule");
    setError(null);
    setNotice(null);
  }

  /** Renamed (or a new timezone) on the Settings page: show it everywhere. */
  function restaurantChanged(next: Restaurant) {
    if (demo?.id === next.id) setDemo(next);
    if (mine?.id === next.id) setMine(next);
  }

  /** The account is gone: back to the login screen, with nothing left over. */
  function accountDeleted() {
    resetAll();
    setUser(null);
  }

  async function logOut() {
    await api.logOut().catch(() => undefined); // logged out either way
    resetAll();
    setUser(null);
  }

  async function tryAsGuest() {
    setError(null);
    setStartingDemo(true);
    try {
      resetAll();
      setUser(await api.guest()); // the effect above then opens their demo
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setStartingDemo(false);
    }
  }

  function loggedIn(next: User) {
    const wasGuest = user?.is_guest;
    setSigningUp(false);
    if (wasGuest && !next.is_guest) {
      // Signed up from the demo: keep it, and set up their own restaurant next.
      setUser(next);
      leaveDemo();
      return;
    }
    resetAll();
    setUser(next);
  }

  async function openDemo(reset: boolean) {
    setBusy(reset ? "Making a fresh demo…" : "Opening the demo…");
    setError(null);
    try {
      enterDemo(await api.openDemo(reset));
      if (reset) setNotice("Demo reset.");
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  /** Leave the demo: back to your restaurant, or to setup if you haven't made one. */
  function leaveDemo() {
    changeView(() => {
      setDemo(null);
      setTab("schedule");
      if (mine) {
        setRestaurantId(mine.id);
        setWeek(thisMonday());
      } else {
        setRestaurantId(null);
        setSetup(true);
      }
    });
  }

  const restaurant = demo ?? mine;
  const reviewing = proposal !== null || update !== null || viewing !== null;

  const visitor = user === null || (user === undefined && (slow || waking));
  if (visitor && authMode === null && !signingUp) {
    return (
      <>
        {error && (
          <p className="bg-red-50 px-4 py-2 text-center text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        <Landing
          onDemo={tryAsGuest}
          onLogIn={() => setAuthMode("login")}
          onSignUp={() => setAuthMode("signup")}
          starting={startingDemo}
        />
      </>
    );
  }
  if (user === undefined && authMode === null) {
    return waking ? (
      <div className="mx-auto max-w-sm p-10 text-center text-sm text-slate-600" role="status">
        <p className="font-medium text-slate-800">Starting ShiftSense…</p>
        <p className="mt-2">
          Starting up. This can take a minute.
        </p>
      </div>
    ) : (
      <p className="p-10 text-center text-sm text-slate-500">Loading…</p>
    );
  }
  if (user === null || user === undefined || signingUp) {
    return (
      <main className="p-6">
        {error && <p className="mx-auto mb-4 max-w-sm text-center text-sm text-red-700">{error}</p>}
        <AuthScreen
          key={signingUp ? "signup" : (authMode ?? "login")}
          initialMode={signingUp ? "signup" : (authMode ?? "login")}
          guest={signingUp}
          onDone={(next) => {
            setAuthMode(null);
            loggedIn(next);
          }}
          onTryDemo={signingUp ? undefined : tryAsGuest}
          onCancel={
            signingUp
              ? () => setSigningUp(false)
              : start === "login"
                ? () => router.push("/") // the landing page
                : () => setAuthMode(null)
          }
        />
      </main>
    );
  }

  return (
    <div className="flex min-h-screen">
      {!setup && (
        <Sidebar
          page={tab}
          onPage={switchTab}
          mobileOpen={menuOpen}
          onMobileClose={() => setMenuOpen(false)}
        />
      )}
    <main className="mx-auto w-full min-w-0 max-w-7xl grow p-6">
      {demo && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm text-brand-800">
          <span className="grow">
            {user?.is_guest
              ? "You're a guest. Sign up to keep your work."
              : mine
                ? `Demo restaurant. Nothing here touches ${mine.name}.`
                : "Demo restaurant. Nothing here is real."}
          </span>
          {user?.is_guest ? (
            <button
              className="rounded-md bg-brand-600 px-3 py-1 font-medium text-white hover:bg-brand-700"
              onClick={() => setSigningUp(true)}
            >
              Sign up
            </button>
          ) : (
            <button
              className="rounded-md border border-brand-200 bg-white px-3 py-1 hover:bg-brand-100"
              onClick={leaveDemo}
            >
              ← {mine ? `Back to ${mine.name}` : "Back to setup"}
            </button>
          )}
          <button
            className="rounded-md border border-brand-200 bg-white px-3 py-1 hover:bg-brand-100"
            onClick={() => openDemo(true)}
            title="Start the demo again from scratch"
          >
            Reset demo
          </button>
        </div>
      )}

      <header className="mb-6 flex flex-col gap-3">
        <div className="flex items-center gap-3">
          {!setup && <MenuButton onClick={() => setMenuOpen(true)} />}
          {setup ? (
            <span className="flex items-center gap-2.5">
              <ShiftSenseMark size={28} />
              <span className="text-[15px] text-[#141414]">
                <b>Shift</b>Sense
              </span>
            </span>
          ) : (
            restaurant && (
              <span className="flex min-w-0 items-center gap-2.5">
                <Logo src={pictureUrl.logo(restaurant.id, restaurant.logo_version)} size={30} />
                <span className="truncate text-[15px] font-semibold text-slate-900">
                  {restaurant.name}
                </span>
              </span>
            )
          )}
          <span className="grow" />
          {!setup && !demo && mine && (
            <button
              className="text-sm text-sky-800 hover:underline"
              onClick={() => openDemo(false)}
              title="Sample bistro, 25 people"
            >
              Try the demo
            </button>
          )}
          {user && (
            <AccountMenu
              user={user}
              mine={mine}
              inDemo={demo !== null}
              pages={!setup}
              onPage={switchTab}
              onOpenDemo={() => openDemo(false)}
              onLeaveDemo={leaveDemo}
              onSignUp={() => setSigningUp(true)}
              onLogOut={logOut}
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="grow text-[28px] font-bold leading-tight tracking-tight">
            {setup ? "Welcome" : tab === "account" ? "Settings" : PAGE_TITLES[tab]}
          </h1>
          {(tab === "schedule" || tab === "team" || tab === "templates" || tab === "history") && !setup && (
            <div className="flex items-center rounded-lg border border-slate-300 bg-white text-sm font-medium">
              <button
                className="px-3 py-1.5 hover:bg-slate-100"
                onClick={() => keepImport(() => setWeek(addDays(week, -7)))}
                aria-label="Previous week"
              >
                ‹
              </button>
              <span className="px-2">Week of {formatDate(week)}</span>
              <button
                className="px-3 py-1.5 hover:bg-slate-100"
                onClick={() => keepImport(() => setWeek(addDays(week, 7)))}
                aria-label="Next week"
              >
                ›
              </button>
            </div>
          )}
        </div>
      </header>

      {setup && <SetupScreen onCreated={created} />}

      {!setup && tab === "team" && restaurantId !== null && (
        <StaffPage restaurantId={restaurantId} week={week} hint={teamHint} />
      )}
      {!setup && tab === "rules" && restaurantId !== null && (
        <RulesPage
          key={restaurantId}
          restaurantId={restaurantId}
          onShow={showShift}
          onTeam={(hint) => {
            switchTab("team");
            setTeamHint(hint);
          }}
          onSchedule={() => switchTab("schedule")}
        />
      )}
      {!setup && tab === "templates" && restaurantId !== null && (
        <TemplatesPage
          key={restaurantId}
          restaurantId={restaurantId}
          week={week}
          onUse={(template) => {
            switchTab("schedule");
            addTemplateWeek(template);
          }}
        />
      )}
      {!setup && tab === "history" && restaurantId !== null && (
        <HistoryPage restaurantId={restaurantId} week={week} onOpenWeek={() => switchTab("schedule")}
          onView={viewVersion}
        />
      )}
      {!setup && (tab === "account" || tab === "settings") && (
        <div className="mb-6 flex gap-1 border-b border-slate-200" role="tablist">
          {(
            [
              ["account", "My account"],
              ["settings", "Restaurant"],
            ] as const
          ).map(([page, label]) => (
            <button
              key={page}
              role="tab"
              aria-selected={tab === page}
              onClick={() => switchTab(page)}
              className={`-mb-px border-b-2 px-4 pb-3 text-[15px] font-semibold ${
                tab === page
                  ? "border-brand-600 text-brand-700"
                  : "border-transparent text-slate-500 hover:text-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {!setup && tab === "settings" && restaurantId !== null && (
        <SettingsPage key={restaurantId} restaurantId={restaurantId} onChanged={restaurantChanged} />
      )}
      {tab === "account" && user && (
        <AccountPage
          user={user}
          onSignUp={() => setSigningUp(true)}
          onDeleted={accountDeleted}
          onUserChanged={setUser}
        />
      )}
      {!setup && tab === "help" && (
        <HelpPage onPage={switchTab} onDemo={demo ? undefined : () => openDemo(false)} />
      )}

      {!setup && tab === "schedule" && (
        <>
          {error && <Banner tone="red">{error}</Banner>}
          {notice && <Banner tone="green">{notice}</Banner>}
          {busy && <Banner tone="slate">{busy}</Banner>}
          {importing && importing !== week && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-sky-300 bg-sky-50 px-4 py-3 text-sm text-sky-900">
              <span>
                Unfinished upload for {formatDate(importing)}.
              </span>
              <button
                className="rounded-md border border-sky-700 px-2 py-0.5 text-xs text-sky-800 hover:bg-sky-100"
                onClick={() => keepImport(() => setWeek(importing))}
              >
                Resume
              </button>
            </div>
          )}

          {risk && !reviewing && !busy && data && (
            <RiskSummary report={risk} shifts={data.shifts} onClose={() => setRisk(null)} />
          )}

          {why && data && !busy && (
            <WhyPanel
              title={why.title}
              explanation={why.explanation}
              shifts={data.shifts}
              onCallOut={
                why.callOut
                  ? () => {
                      setSelection(why.callOut!);
                      setWhy(null);
                    }
                  : undefined
              }
              onClose={() => setWhy(null)}
            />
          )}

          {data && data.callouts.length > 0 && !reviewing && (
            <CalloutList
              callouts={data.callouts}
              shifts={data.shifts}
              published={data.schedule}
              onCancel={busy ? undefined : cancelCallout}
            />
          )}

          {selection && !busy && (
            <CalloutPanel
              selection={selection}
              onConfirm={callOut}
              onCancel={() => setSelection(null)}
            />
          )}

          {proposal && !busy && data?.schedule && (
            <OptionsPanel
              restaurantId={restaurantId!}
              proposal={proposal}
              published={data.schedule}
              shifts={data.shifts}
              callouts={data.callouts}
              onSelect={(index) => setProposal({ ...proposal, selected: index })}
              onApprove={approve}
              onDiscard={() => {
                setProposal(null);
                setWhy(null);
              }}
            />
          )}

          {data && restaurant && data.lastWeekShifts === 0 && !reviewing && (
            <Checklist
              name={restaurant.name}
              staffCount={data.staffCount}
              shiftCount={data.shifts.length}
              published={data.schedule !== null}
              onAddStaff={() => switchTab("team")}
            />
          )}

          {data && data.shifts.length > 0 && !reviewing && !busy && restaurantId !== null && (
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              <button
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-100"
                onClick={() => {
                  setWhy(null);
                  setNotice(null);
                  setError(null);
                  setEditing({});
                }}
              >
                + Add shift
              </button>
              {data.shifts.length > 0 && (
                <button
                  className="rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700"
                  onClick={proposeUpdate}
                  title="Re-plan with the fewest changes"
                >
                  {data.schedule ? "Update schedule" : "Create schedule"}
                </button>
              )}
              <span className="ml-auto">
                {savingTemplate ? (
                  <SaveTemplate onSave={saveTemplate} onCancel={() => setSavingTemplate(false)} />
                ) : (
                  <button
                    className="text-slate-600 hover:underline"
                    onClick={() => setSavingTemplate(true)}
                    title="Reuse these shifts on another week"
                  >
                    Save week as template
                  </button>
                )}
              </span>
            </div>
          )}

          {editing && restaurantId !== null && !busy && (
            <ShiftEditor
              key={editing.shift?.id ?? "new"}
              restaurantId={restaurantId}
              week={week}
              shift={editing.shift}
              onSaved={(message) => {
                setEditing(null);
                setNotice(message);
                setReloads((n) => n + 1);
              }}
              onClose={() => setEditing(null)}
              onLocksChanged={() => setReloads((n) => n + 1)}
            />
          )}

          {viewing && data && !busy && (
            <ViewingBar
              version={viewing}
              live={data.schedule}
              onRestore={restoreViewed}
              onBack={() => setViewing(null)}
            />
          )}

          {update && data && !busy && (
            <UpdatePanel
              update={update}
              published={data.schedule}
              shifts={data.shifts}
              onApprove={publishUpdate}
              onFill={fillSeats}
              onDiscard={() => {
                setUpdate(null);
                setPendingUpload(null);
              }}
            />
          )}

          {data && data.shifts.length === 0 && !editing && importing !== week && !busy && (
            <EmptyWeek
              lastWeekShifts={data.lastWeekShifts}
              templates={data.templates}
              onAdd={() => {
                setNotice(null);
                setError(null);
                setEditing({});
              }}
              onImport={() => {
                setNotice(null);
                setError(null);
                setImporting(week);
              }}
              onCopyLastWeek={copyLastWeek}
              onUseTemplate={addTemplateWeek}
              onDeleteTemplate={deleteTemplate}
            />
          )}

          {data && data.shifts.length > 0 && (
            <WeekView
              week={week}
              shifts={data.shifts}
              published={data.schedule}
              proposal={
                viewing
                  ? { draft: { ...viewing, changes: differences(data.schedule, viewing) } }
                  : update
                  ? { draft: update.draft }
                  : proposal && data.schedule
                    ? previewOf(proposal, data.schedule)
                    : null
              }
              selection={selection}
              locked={viewing ? null : lockedLookup(data.locks)}
              note={viewing ? `Green: only in version ${viewing.revision_number} · Red: only in the live one` : undefined}
              risks={risk && !reviewing ? riskLookup(risk) : null}
              onCheckRisk={busy || reviewing ? undefined : checkRisk}
              highlight={highlight}
              onSelect={busy || reviewing ? undefined : selectPerson}
              onEditShift={
                busy || reviewing
                  ? undefined
                  : (shift) => {
                      setWhy(null);
                      setNotice(null);
                      setError(null);
                      setEditing({ shift });
                    }
              }
            />
          )}
        </>
      )}

      {/* Kept mounted (just hidden) on the Staff tab and other weeks, so an import in progress
          survives a visit there: the rows read from the file and any edits stay put. */}
      {!setup && importing && restaurantId !== null && (
        <div hidden={tab !== "schedule" || week !== importing || busy !== null}>
          <ImportPanel
            key={importing} // a new import, for another week, starts fresh
            restaurantId={restaurantId}
            week={importing}
            onSaved={imported}
            onClose={() => setImporting(null)}
            onAddByHand={() => {
              setImporting(null);
              setEditing({});
            }}
          />
        </div>
      )}
    </main>
    </div>
  );
}

// Panels

/** For each "not placed" line, what has happened to that seat since (after Fill):
 *  the same person placed now, someone else in their place, or nothing yet.
 *  Each person Fill added answers one line only. */
function seatOutcomes(upload: Upload, assignments: Assignment[]): (string | null)[] {
  const fromFile = new Set(upload.fromFile.map((a) => `${a.shift_id}|${a.employee_id}`));
  const added = new Map<string, Assignment[]>(); // seat -> people Fill put there
  for (const a of assignments) {
    if (fromFile.has(`${a.shift_id}|${a.employee_id}`)) continue;
    const seat = `${a.shift_id}|${a.role}`;
    added.set(seat, [...(added.get(seat) ?? []), a]);
  }
  const outcomes: (string | null)[] = upload.unplaced.map(() => null);
  // First the people who are now in the very seat they were missing from…
  upload.unplaced.forEach((u, i) => {
    const seat = added.get(`${u.shift_id}|${u.role}`) ?? [];
    const same = seat.findIndex((a) => a.employee_name.toLowerCase() === u.name.toLowerCase());
    if (same >= 0) {
      outcomes[i] = "Placed now.";
      seat.splice(same, 1);
    }
  });
  // …then anyone else Fill put in a seat that's still unexplained.
  upload.unplaced.forEach((u, i) => {
    if (outcomes[i]) return;
    const other = (added.get(`${u.shift_id}|${u.role}`) ?? []).shift();
    if (other) outcomes[i] = `Filled by ${other.employee_name}.`;
  });
  return outcomes;
}

function CalloutPanel({
  selection,
  onConfirm,
  onCancel,
}: {
  selection: Selection;
  onConfirm: (restOfDay: boolean) => void;
  onCancel: () => void;
}) {
  const [restOfDay, setRestOfDay] = useState(true);
  const { assignment, shift } = selection;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm">
      <p className="grow text-[15px]">
        <strong>{assignment.employee_name}</strong> can&apos;t work{" "}
        <strong>{shiftName(shift)}</strong> ({assignment.role})?
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={restOfDay}
          onChange={(e) => setRestOfDay(e.target.checked)}
        />
        Off for the rest of the day
      </label>
      <button className={primary} onClick={() => onConfirm(restOfDay)}>
        Call out &amp; find cover
      </button>
      <button className="px-2 py-1.5 text-slate-600 hover:underline" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

/** A re-planned week (or a first schedule), waiting for the manager's approval. */
/** Who is placed differently in `after` than in `before`, one entry per person and shift. */
function differences(before: Schedule | null, after: Schedule): Change[] {
  const roles = (schedule: Schedule | null) =>
    new Map((schedule?.assignments ?? []).map((a) => [`${a.shift_id}-${a.employee_id}`, a]));
  const then = roles(before);
  const now = roles(after);
  return [...new Set([...then.keys(), ...now.keys()])].flatMap((key) => {
    const was = then.get(key);
    const is = now.get(key);
    if (was?.role === is?.role) return [];
    const any = (is ?? was)!;
    return [
      {
        shift_id: any.shift_id,
        employee_id: any.employee_id,
        before_role: was?.role ?? null,
        after_role: is?.role ?? null,
      },
    ];
  });
}

/** Above the grid while an old version is shown: what it is, and the way out. */
function ViewingBar({
  version,
  live,
  onRestore,
  onBack,
}: {
  version: Schedule;
  live: Schedule | null;
  onRestore: () => void;
  onBack: () => void;
}) {
  const count = differences(live, version).length;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 text-sm">
      <span className="min-w-56 grow">
        <b>Viewing version {version.revision_number}</b>
        <span className="text-slate-600">
          {" "}
          · read only ·{" "}
          {count === 0
            ? "same as the live one"
            : `${count} change${count === 1 ? "" : "s"} from the live one`}
        </span>
      </span>
      {count > 0 && (
        <button className={secondary} onClick={onRestore} title="Review it first, then publish">
          Make this live again
        </button>
      )}
      <button className={primary} onClick={onBack}>
        Back to live
      </button>
    </div>
  );
}

function UpdatePanel({
  update,
  published,
  shifts,
  onApprove,
  onFill,
  onDiscard,
}: {
  update: Update;
  published: Schedule | null;
  shifts: Shift[];
  onApprove: (acceptShortages: boolean) => void;
  onFill: () => void;
  onDiscard: () => void;
}) {
  const [acceptShortages, setAcceptShortages] = useState(false);
  const { draft, first, upload } = update;
  const missing = totalMissing(draft);
  const names = nameLookup(draft, ...(published ? [published] : []));
  const changes = draft.changes ?? [];
  const byShift = new Map(shifts.map((s) => [s.id, s]));
  const outcomes = upload ? seatOutcomes(upload, draft.assignments) : [];

  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm">
      <h2 className="mb-1 text-base font-bold">
        {update.restored
          ? `Bring back version ${update.restored}: ${changes.length} change${changes.length === 1 ? "" : "s"}`
          : upload
          ? `${upload.fromFile.length} ${
              upload.fromFile.length === 1 ? "spot" : "spots"
            } filled from ${upload.file}`
          : first
            ? `New schedule: ${draft.assignments.length} assignments`
            : `${changes.length} change${changes.length === 1 ? "" : "s"}`}
      </h2>
      {upload && upload.unplaced.length > 0 && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
          <p className="font-medium">Not placed from your file</p>
          <ul className="mt-1 space-y-0.5">
            {upload.unplaced.map((u, i) => {
              const shift = byShift.get(u.shift_id);
              const outcome = outcomes[i];
              return (
                <li key={i}>
                  {shift ? shiftName(shift) : "A shift"} ({u.role}): {u.reason}
                  {outcome && (
                    <span className="font-medium text-emerald-800"> {outcome}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <p className="mb-3 text-slate-600">
        {update.restored
          ? "Changed only where it no longer fits. Nothing is live until you publish."
          : upload
          ? "Nothing is live until you publish."
          : first
            ? "Nothing is live until you publish."
            : "Fewest changes. Nothing is live until you publish."}
        {missing > 0 && ` ${spots(missing)} still.`}
      </p>

      {!first && (
        <ul className="mb-3 max-h-48 space-y-0.5 overflow-y-auto">
          {changes.map((c) => {
            const shift = byShift.get(c.shift_id);
            const where = shift ? shiftName(shift) : "a removed shift";
            const name = names.get(c.employee_id) ?? `#${c.employee_id}`;
            return (
              <li
                key={`${c.shift_id}-${c.employee_id}`}
                className={c.after_role ? "text-emerald-800" : "text-red-700"}
              >
                {c.after_role
                  ? `+ ${name} on ${where} (${c.after_role}${c.before_role ? `, was ${c.before_role}` : ""})`
                  : `− ${name} off ${where} (${c.before_role})`}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {upload?.stuck && missing > 0 && (
          <span className="text-slate-600">
            No one fits {missing === 1 ? "this spot" : "these spots"} yet. Add hours or roles on the
            Team page.
          </span>
        )}
        {upload && !upload.stuck && missing > 0 && (
          <button
            className={secondary}
            onClick={onFill}
          >
            Fill {spots(missing)}
          </button>
        )}
        {missing > 0 && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={acceptShortages}
              onChange={(e) => setAcceptShortages(e.target.checked)}
            />
            Publish with {spots(missing)}
          </label>
        )}
        <button
          className="rounded-lg bg-brand-600 px-3.5 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
          disabled={missing > 0 && !acceptShortages}
          onClick={() => onApprove(acceptShortages)}
        >
          Approve &amp; publish
        </button>
        <button className="px-2 py-1.5 text-slate-600 hover:underline" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </div>
  );
}

/** The grid's view of an option: the published week with the option applied. */
function previewOf(proposal: Proposal, published: Schedule): Preview {
  const option = proposal.report.options[proposal.selected];
  return {
    draft: {
      ...published,
      status: "draft",
      revision_number: published.revision_number + 1,
      assignments: option.assignments,
      changes: option.change_list,
      shortages: option.shortages,
    },
  };
}

function OptionsPanel({
  restaurantId,
  proposal,
  published,
  shifts,
  callouts,
  onSelect,
  onApprove,
  onDiscard,
}: {
  restaurantId: number;
  proposal: Proposal;
  published: Schedule;
  shifts: Shift[];
  callouts: Callout[];
  onSelect: (index: number) => void;
  onApprove: (acceptShortages: boolean) => void;
  onDiscard: () => void;
}) {
  const { report, calledOut, selected } = proposal;
  const option = report.options[selected];
  const missing = option.shortages.reduce((total, s) => total + s.missing, 0);
  const [accepted, setAccepted] = useState(false);
  const [people, setPeople] = useState<Map<number, Employee>>(new Map());
  const names = nameLookup(published, previewOf(proposal, published).draft);
  const where = shiftName(calledOut.shift);

  // Phone numbers and photos for the cards.
  useEffect(() => {
    api
      .employees(restaurantId)
      .then((found) => setPeople(new Map(found.map((e) => [e.id, e]))))
      .catch(() => setPeople(new Map()));
  }, [restaurantId]);

  const summaries = report.options.map((o) =>
    optionSummary(o, report.options, calledOut, callouts, names, shifts),
  );
  // What every option has in common is said once, above the cards.
  const shared = summaries[0].facts.filter((fact) =>
    summaries.every((s) => s.facts.some((f) => f.text === fact.text)),
  );
  const sharedText = new Set(shared.map((f) => f.text));
  const covers = report.options.filter((o) => o.cover).length;
  const lines = changeLines(option, calledOut, shifts);
  const [mine, others] = [lines.filter((l) => l.mine), lines.filter((l) => !l.mine)];
  const earlier = summaries[selected].earlier;

  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm">
      <p className="text-base font-bold">
        {calledOut.assignment.employee_name} can&apos;t make {where} ({report.role})
      </p>
      <p className="mb-3 text-slate-600">
        {covers === 0
          ? "No one can cover it"
          : `${covers} ${covers === 1 ? "person" : "people"} can cover it, best first`}
      </p>

      {shared.length > 0 && report.options.length > 1 && (
        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            Every option
          </span>
          {shared.map((fact) => (
            <span key={fact.text} className={`rounded-full px-2.5 py-0.5 text-[13px] ${TAG[fact.tone]}`}>
              {fact.text}
            </span>
          ))}
        </div>
      )}

      <div className="mb-5 grid gap-3 md:grid-cols-3">
        {report.options.map((choice, index) => {
          const on = index === selected;
          const person = choice.cover ? people.get(choice.cover.employee_id) : undefined;
          const own = summaries[index].facts.filter(
            (fact) => report.options.length === 1 || !sharedText.has(fact.text),
          );
          const max = choice.cover_max_hours ?? 0;
          const hours = choice.cover_week_hours ?? 0;
          const full = choice.cover !== null && max > 0 && hours >= max;
          return (
            // A div, not a button: the selected card holds a phone link.
            <div
              key={choice.cover?.employee_id ?? "empty"}
              role="button"
              tabIndex={0}
              onClick={() => {
                onSelect(index);
                setAccepted(false);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onSelect(index);
                setAccepted(false);
              }}
              aria-pressed={on}
              className={`flex cursor-pointer flex-col rounded-xl px-4 py-3 text-left ${
                on
                  ? "border-2 border-brand-600 bg-brand-50/40"
                  : "border border-slate-200 bg-white hover:border-slate-400"
              }`}
            >
              <span className="mb-3 flex items-center gap-2.5">
                {choice.cover ? (
                  <Avatar
                    name={choice.cover.name}
                    src={person ? pictureUrl.photo(restaurantId, person.id, person.photo_version) : null}
                    size={34}
                  />
                ) : (
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full border-[1.5px] border-dashed border-amber-600 bg-amber-50 text-amber-800">
                    –
                  </span>
                )}
                <span className="grow text-[15px] font-semibold">
                  {choice.cover ? choice.cover.name : "Leave it open"}
                </span>
                {index === 0 && report.options.length > 1 && <Badge tone="green">Best</Badge>}
                {index > 0 && sameRank(choice, report.options[0]) && (
                  <Badge tone="green">Equally good</Badge>
                )}
              </span>

              {choice.cover && choice.cover_week_hours !== null && (
                <span className="mb-3 block">
                  <span className="mb-1 flex justify-between text-xs text-slate-600">
                    <span>Hours this week, after</span>
                    <span className={`font-semibold ${full ? "text-amber-800" : "text-slate-900"}`}>
                      {round(hours)} / {max} h
                    </span>
                  </span>
                  <span className="block h-1.5 overflow-hidden rounded-full bg-slate-200">
                    <span
                      className={`block h-1.5 ${full ? "bg-amber-600" : "bg-brand-600"}`}
                      style={{ width: `${max > 0 ? Math.min(100, (100 * hours) / max) : 0}%` }}
                    />
                  </span>
                </span>
              )}

              {own.length > 0 && (
                <span className="flex flex-wrap gap-1.5">
                  {own.map((fact) => (
                    <span key={fact.text} className={`rounded-md px-2 py-0.5 text-xs ${TAG[fact.tone]}`}>
                      {fact.text}
                    </span>
                  ))}
                </span>
              )}

              {(on || person?.phone) && (
                <span
                  className={`mt-auto flex items-center justify-between gap-2 border-t pt-2.5 text-xs ${
                    on ? "mt-3 border-brand-100" : "mt-3 border-slate-200"
                  }`}
                >
                  <span className="font-semibold text-brand-700">{on && "✓ Selected"}</span>
                  {person?.phone && (
                    // Call before choosing: ask if they can come in.
                    <a
                      href={`tel:${person.phone.replace(/[^+\d]/g, "")}`}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="font-semibold text-brand-700 hover:underline"
                    >
                      📞 {person.phone}
                    </a>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>

      <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">What changes</p>
      <div className="mb-4 overflow-hidden rounded-xl border border-slate-200">
        {mine.map((line) => (
          <ChangeLine key={line.key} line={line} names={names} />
        ))}
        {others.length > 0 && (
          <p className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {earlier.length > 0 ? "Also changes, for earlier call-outs" : "Also changes"}
          </p>
        )}
        {others.map((line) => (
          <ChangeLine key={line.key} line={line} names={names} />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        {missing > 0 && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            Publish with {spots(missing)} this week
          </label>
        )}
        <button
          className="rounded-lg bg-brand-600 px-3.5 py-2 font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          disabled={missing > 0 && !accepted}
          onClick={() => onApprove(missing > 0)}
        >
          Approve &amp; publish
        </button>
        <button className="px-2 py-1.5 text-slate-600 hover:underline" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </div>
  );
}

const TAG = {
  green: "bg-emerald-50 text-emerald-700",
  amber: "bg-amber-50 text-amber-800",
  slate: "bg-slate-100 text-slate-700",
} as const;

type Fact = { text: string; tone: keyof typeof TAG };

/** One shift and role in a cover option: who comes off, who goes on, what stays open. */
type Line = {
  key: string;
  shift: Shift | undefined;
  role: string;
  off: number[];
  on: number[];
  open: number;
  mine: boolean; // the call-out being covered
};

function changeLines(option: RepairOption, calledOut: Selection, shifts: Shift[]): Line[] {
  const lines = new Map<string, Line>();
  const line = (shiftId: number, role: string) => {
    const key = `${shiftId}-${role}`;
    if (!lines.has(key)) {
      lines.set(key, {
        key,
        shift: shifts.find((s) => s.id === shiftId),
        role,
        off: [],
        on: [],
        open: 0,
        mine: false,
      });
    }
    return lines.get(key)!;
  };
  for (const change of option.change_list) {
    if (change.before_role !== null && change.before_role !== change.after_role) {
      line(change.shift_id, change.before_role).off.push(change.employee_id);
    }
    if (change.after_role !== null && change.before_role !== change.after_role) {
      line(change.shift_id, change.after_role).on.push(change.employee_id);
    }
  }
  for (const found of lines.values()) {
    found.mine =
      (found.shift?.id === calledOut.shift.id && found.role === calledOut.assignment.role) ||
      found.off.includes(calledOut.assignment.employee_id);
    const short = option.shortages.find((s) => s.shift_id === found.shift?.id && s.role === found.role);
    found.open = Math.min(short?.missing ?? 0, Math.max(0, found.off.length - found.on.length));
  }
  return [...lines.values()].sort(
    (a, b) =>
      Number(b.mine) - Number(a.mine) ||
      (a.shift?.local_date ?? "").localeCompare(b.shift?.local_date ?? "") ||
      (a.shift?.local_start ?? "").localeCompare(b.shift?.local_start ?? ""),
  );
}

function ChangeLine({ line, names }: { line: Line; names: Map<number, string> }) {
  const name = (id: number) => names.get(id) ?? "Someone";
  return (
    <div
      className={`grid grid-cols-1 gap-x-3 gap-y-1.5 border-b border-slate-200 px-3 py-2.5 last:border-b-0 sm:grid-cols-[170px_1fr] sm:items-center ${
        line.mine ? "bg-brand-50" : ""
      }`}
    >
      <div>
        <div className={`font-semibold ${line.mine ? "text-brand-800" : ""}`}>
          {line.shift ? shiftName(line.shift) : "A shift"}
        </div>
        <div className="text-xs text-slate-600">
          {line.role}
          {line.mine && " · this call-out"}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {line.off.map((id) => (
          <span key={`off-${id}`} className="rounded-md bg-red-50 px-2 py-0.5 text-red-700 line-through">
            {name(id)}
          </span>
        ))}
        {line.off.length > 0 && (line.on.length > 0 || line.open > 0) && (
          <span className="text-slate-400" aria-label="replaced by">
            →
          </span>
        )}
        {line.on.map((id) => (
          <span key={`on-${id}`} className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
            + {name(id)}
          </span>
        ))}
        {Array.from({ length: line.open }, (_, i) => (
          <span
            key={`open-${i}`}
            className="rounded-md border-[1.5px] border-dashed border-amber-600 bg-amber-50 px-2 py-px font-semibold text-amber-800"
          >
            Open spot
          </span>
        ))}
      </div>
    </div>
  );
}

/** What a cover option means, as short facts. Shared ones are shown once above the cards. */
function optionSummary(
  option: RepairOption,
  all: RepairOption[],
  calledOut: Selection,
  callouts: Callout[],
  names: Map<number, string>,
  shifts: Shift[],
): { facts: Fact[]; earlier: number[] } {
  const calledOutId = calledOut.assignment.employee_id;
  const moved = new Set(option.change_list.map((c) => c.employee_id));
  const who = (ids: number[]) => list(ids.map((id) => names.get(id) ?? "someone"));
  const facts: Fact[] = [];

  const count = changeLines(option, calledOut, shifts).length;
  facts.push({ text: count === 1 ? "1 shift changes" : `${count} shifts change`, tone: "slate" });

  const earlier = callouts
    .map((c) => c.employee_id)
    .filter((id, i, ids) => id !== calledOutId && moved.has(id) && ids.indexOf(id) === i);
  const others = [...moved].filter(
    (id) => id !== calledOutId && id !== option.cover?.employee_id && !earlier.includes(id),
  );
  if (others.length > 0) facts.push({ text: `Also moves ${who(others)}`, tone: "slate" });
  if (earlier.length > 0) facts.push({ text: `Covers ${who(earlier)} too`, tone: "slate" });
  if (option.extra_missing > 0) {
    facts.push({
      text: `Leaves ${option.extra_missing} more open spot${option.extra_missing === 1 ? "" : "s"}`,
      tone: "amber",
    });
  }

  if (option.cover && option.cover_week_hours !== null && option.cover_max_hours) {
    const load = (o: RepairOption) =>
      o.cover && o.cover_week_hours !== null && o.cover_max_hours
        ? o.cover_week_hours / o.cover_max_hours
        : Infinity;
    const covering = all.filter((o) => o.cover);
    const lowest = Math.min(...covering.map(load));
    if (covering.length > 1 && load(option) === lowest && covering.filter((o) => load(o) === lowest).length === 1) {
      facts.push({ text: "Most room to spare", tone: "green" });
    }
    if (option.cover_week_hours >= option.cover_max_hours) {
      facts.push({ text: "Reaches max hours", tone: "amber" });
    }
  }
  for (const id of option.cover_same_day_shift_ids) {
    const shift = shifts.find((s) => s.id === id);
    if (shift) facts.push({ text: `Double shift: also ${shiftName(shift)}`, tone: "slate" });
  }
  const fairness = option.fairness_change_hours - all[0].fairness_change_hours;
  if (fairness > 0) facts.push({ text: `Hours less even (+${round(fairness)} h)`, tone: "slate" });
  return { facts, earlier };
}

/** "Viktor", "Viktor and Ben", "Viktor, Ben and Asha". */
function list(words: string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** Same ranking as the best option: as short, as few changes, as fair, same load. */
function sameRank(option: RepairOption, best: RepairOption): boolean {
  const load = (o: RepairOption) =>
    o.cover_week_hours !== null && o.cover_max_hours ? o.cover_week_hours / o.cover_max_hours : 0;
  return (
    option.extra_missing === best.extra_missing &&
    option.changes === best.changes &&
    option.fairness_change_hours === best.fairness_change_hours &&
    load(option) === load(best)
  );
}

/** Short reasons to pick (or not pick) an option, compared with the best one. */
function round(hours: number): string {
  return Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
}

// The grid

function WeekView({
  week,
  shifts,
  published,
  proposal,
  selection,
  risks,
  onCheckRisk,
  onSelect,
  onEditShift,
  highlight = null,
  note,
  locked = null,
}: {
  week: string;
  shifts: Shift[];
  published: Schedule | null;
  proposal: Preview | null;
  selection: Selection | null;
  risks: RiskLookup | null;
  onCheckRisk?: () => void;
  onSelect?: (selection: Selection) => void;
  onEditShift?: (shift: Shift) => void;
  highlight?: number | null; // a shift to point at (from the Rules page's "Show")
  note?: string; // replaces the line beside the badges
  locked?: Set<string> | null; // `${shift_id}-${employee_id}` of people locked on
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  // The phone's one-day view: the day picked, until a new shift is pointed at.
  const [choice, setChoice] = useState<{ day: string; highlight: number | null } | null>(null);
  const setDay = (day: string) => setChoice({ day, highlight });

  useEffect(() => {
    if (highlight === null) return;
    for (const id of [`shift-${highlight}`, `m-shift-${highlight}`]) {
      const element = document.getElementById(id);
      if (element?.offsetParent) element.scrollIntoView({ block: "center" }); // the visible one
    }
  }, [highlight, shifts]);

  if (shifts.length === 0) {
    return <EmptyState text="No shifts this week." />;
  }

  const shown = proposal?.draft ?? published;
  const names = published ? nameLookup(published, ...(proposal ? [proposal.draft] : [])) : null;
  const slots = uniqueSlots(shifts);
  const cell = { schedule: shown, proposal, names, selection, risks, locked, onSelect, onEdit: onEditShift };
  const openOn = (d: string) =>
    shifts.some(
      (shift) =>
        shift.local_date === d && shown?.shortages.some((short) => short.shift_id === shift.id),
    );
  const today = days.includes(thisDay()) ? thisDay() : days.find((d) => shifts.some((s) => s.local_date === d));
  const litDay = shifts.find((s) => s.id === highlight)?.local_date;
  const picked =
    choice && choice.highlight === highlight && days.includes(choice.day)
      ? choice.day
      : (litDay ?? today ?? days[0]);

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        {published ? (
          <>
            <Badge tone="green">Published · version {published.revision_number}</Badge>
            {totalMissing(published) > 0 ? (
              <Badge tone="amber">{spots(totalMissing(published))}</Badge>
            ) : (
              <Badge tone="green">Every spot filled</Badge>
            )}
            <span className="text-slate-600">
              {note ?? (proposal ? "Showing the proposed changes" : "Click a name to record a call-out")}
            </span>
            {onCheckRisk && (
              <button className={`${secondary} ml-auto`} onClick={onCheckRisk}>
                Check call-out risk
              </button>
            )}
          </>
        ) : (
          <>
            <Badge tone="slate">Nothing published yet</Badge>
            {proposal && <span className="text-slate-600">Showing the proposed schedule</span>}
          </>
        )}
      </div>

      {/* Phone: one day at a time. */}
      <div className="md:hidden">
        <div className="-mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Day">
          {days.map((d) => (
            <button
              key={d}
              role="tab"
              aria-selected={d === picked}
              onClick={() => setDay(d)}
              className={`flex w-12 flex-none flex-col items-center gap-0.5 rounded-xl py-2 text-xs ${
                d === picked
                  ? "bg-brand-600 text-white"
                  : "border border-slate-200 bg-white text-slate-700"
              }`}
            >
              <span>{formatDay(d).split(" ")[0]}</span>
              <span className="text-base font-bold">{formatDay(d).split(" ")[1]}</span>
              <span
                aria-label={openOn(d) ? "Has open spots" : undefined}
                className={`h-1.5 w-1.5 rounded-full ${openOn(d) ? "bg-amber-600" : "bg-transparent"}`}
              />
            </button>
          ))}
        </div>
        <div className="space-y-3">
          {shifts
            .filter((s) => s.local_date === picked)
            .sort((x, y) => x.local_start.localeCompare(y.local_start))
            .map((shift) => (
              <article
                key={shift.id}
                id={`m-shift-${shift.id}`}
                className={`rounded-xl border bg-white p-4 ${
                  shift.id === highlight ? "border-2 border-blue-500 bg-blue-50" : "border-slate-200"
                }`}
              >
                <div className="mb-3 flex items-baseline gap-2">
                  <span className="text-base font-bold">{shift.label ?? slotName(shift.local_start.slice(0, 5))}</span>
                  <span className="text-[13px] text-slate-600">
                    {showTime(shift.local_start)}–{showTime(shift.local_end)}
                  </span>
                </div>
                <div className="space-y-3">
                  {roleBands(shift, shown, proposal).map((band) => (
                    <RoleBand key={band.role} shift={shift} band={band} {...cell} />
                  ))}
                </div>
                {onEditShift && (
                  <button
                    className="mt-3 text-xs text-slate-500 hover:text-brand-700 hover:underline"
                    onClick={() => onEditShift(shift)}
                  >
                    Edit shift
                  </button>
                )}
              </article>
            ))}
          {!shifts.some((s) => s.local_date === picked) && <EmptyState text="No shifts this day." />}
        </div>
      </div>

      {/* Desktop: the week. Each role is its own band, lined up across the days. */}
      <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white md:block">
        <table className="w-full min-w-[980px] table-fixed border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 text-left">
              <th className="w-32 px-3 py-2.5 text-xs font-semibold text-slate-600">Shift</th>
              {days.map((d) => (
                <th key={d} className="px-3 py-2.5 text-xs font-semibold text-slate-700">
                  {formatDay(d)}
                </th>
              ))}
            </tr>
          </thead>
          {slots.map((slot) => {
            const byDay = days.map((d) =>
              shifts.find((s) => s.local_date === d && slotKey(s) === slot.key),
            );
            const roles = slotRoles(byDay);
            return (
              <tbody key={slot.key} className="border-t border-slate-200">
                {roles.map((role, index) => (
                  <tr key={role} className="align-top">
                    {index === 0 && (
                      <td rowSpan={roles.length} className="px-3 py-3">
                        <div className="font-semibold">{slot.name}</div>
                        <div className="text-xs text-slate-600">
                          <span className="whitespace-nowrap">{showTime(slot.start)}</span>–
                          <span className="whitespace-nowrap">{showTime(slot.end)}</span>
                        </div>
                      </td>
                    )}
                    {byDay.map((shift, i) => {
                      const band = shift && roleBands(shift, shown, proposal).find((b) => b.role === role);
                      const lit = shift !== undefined && shift.id === highlight;
                      const last = index === roles.length - 1;
                      return (
                        <td
                          key={days[i]}
                          id={shift && index === 0 ? `shift-${shift.id}` : undefined}
                          className={`border-l border-slate-100 px-2.5 ${index === 0 ? "pt-3" : "pt-1.5"} ${
                            last ? "pb-3" : "pb-1.5"
                          } ${
                            lit
                              ? `border-x-2 border-x-blue-500 bg-blue-50 ${index === 0 ? "border-t-2 border-t-blue-500" : ""} ${
                                  last ? "border-b-2 border-b-blue-500" : ""
                                }`
                              : ""
                          }`}
                        >
                          {band && <RoleBand shift={shift} band={band} {...cell} />}
                          {shift && last && onEditShift && (
                            <button
                              className="mt-1.5 text-[11px] text-slate-400 hover:text-brand-700 hover:underline"
                              onClick={() => onEditShift(shift)}
                            >
                              Edit shift
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
    </section>
  );
}

/** Today as "2026-12-02", in the browser's time. */
function thisDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** The roles of one row of the week, in the order the shifts list them. */
function slotRoles(shifts: (Shift | undefined)[]): string[] {
  const roles: string[] = [];
  for (const shift of shifts) {
    for (const requirement of shift?.requirements ?? []) {
      if (!roles.includes(requirement.role)) roles.push(requirement.role);
    }
  }
  return roles;
}

type Band = {
  role: string;
  needed: number;
  people: Assignment[]; // on the shift now (counted)
  added: Set<number>; // employee ids new in the proposed change
  removed: number[]; // employee ids taken off in the proposed change (shown, not counted)
  open: number; // spots nobody fills
};

function roleBands(shift: Shift, schedule: Schedule | null, proposal: Preview | null): Band[] {
  const changes = proposal?.draft.changes ?? [];
  return shift.requirements.map((requirement) => ({
    role: requirement.role,
    needed: requirement.count,
    people:
      schedule?.assignments.filter((a) => a.shift_id === shift.id && a.role === requirement.role) ?? [],
    added: new Set(
      changes
        .filter((c) => c.shift_id === shift.id && c.after_role === requirement.role)
        .map((c) => c.employee_id),
    ),
    removed: changes
      .filter((c) => c.shift_id === shift.id && c.before_role === requirement.role)
      .map((c) => c.employee_id),
    open:
      schedule?.shortages.find((s) => s.shift_id === shift.id && s.role === requirement.role)
        ?.missing ?? 0,
  }));
}

const CHIP = "flex w-full items-center gap-1.5 truncate rounded-md px-2 py-1 text-left text-[13px]";

/** One role on one shift: "COOK 2/2", then a chip per person, open spot and removed person. */
function RoleBand({
  shift,
  band,
  schedule,
  names,
  selection,
  risks,
  locked,
  onSelect,
}: {
  shift: Shift;
  band: Band;
  schedule: Schedule | null;
  proposal: Preview | null;
  names: Map<number, string> | null;
  selection: Selection | null;
  risks: RiskLookup | null;
  locked: Set<string> | null;
  onSelect?: (selection: Selection) => void;
  onEdit?: (shift: Shift) => void;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
        <span className="truncate">{band.role}</span>
        {schedule && (
          <span className={band.open > 0 ? "text-amber-800" : ""}>
            {band.people.length}/{band.needed}
          </span>
        )}
      </div>
      <ul className="space-y-1">
        {band.people.map((person) => {
          const isAdded = band.added.has(person.employee_id);
          const isSelected =
            selection?.assignment.employee_id === person.employee_id &&
            selection.shift.id === shift.id;
          const personRisk = risks?.get(`${shift.id}-${person.employee_id}`);
          const isLocked = locked?.has(`${shift.id}-${person.employee_id}`) ?? false;
          const lockIcon = isLocked && (
            <span className="ml-auto shrink-0 text-[11px]" title="Locked on by you" aria-label="Locked on">
              🔒
            </span>
          );
          const look = isSelected
            ? "bg-brand-100 font-semibold text-brand-800"
            : isAdded
              ? "bg-emerald-50 font-semibold text-emerald-700"
              : riskBackground(personRisk) || "bg-slate-100 text-slate-900";
          return (
            <li key={person.employee_id}>
              {onSelect ? (
                <button
                  className={`${CHIP} ${look} hover:ring-1 hover:ring-slate-300`}
                  onClick={() => onSelect({ assignment: person, shift })}
                  title={riskTitle(person.employee_name, personRisk)}
                >
                  {personRisk && personRisk.level !== "covered" && (
                    <span
                      className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                        personRisk.level === "no_fix" ? "bg-red-600" : "bg-amber-500"
                      }`}
                    />
                  )}
                  <span className="truncate">{person.employee_name}</span>
                  {lockIcon}
                </button>
              ) : (
                <span className={`${CHIP} ${look}`}>
                  {isAdded && "+ "}
                  <span className="truncate">{person.employee_name}</span>
                  {lockIcon}
                </span>
              )}
            </li>
          );
        })}
        {Array.from({ length: band.open }, (_, i) => (
          <li
            key={`open-${i}`}
            className={`${CHIP} border-[1.5px] border-dashed border-amber-600 bg-amber-50 py-[3px] font-semibold text-amber-800`}
          >
            Open spot
          </li>
        ))}
        {band.removed.map((id) => (
          <li key={`removed-${id}`} className={`${CHIP} bg-red-50 text-red-700 line-through`}>
            {names?.get(id) ?? "Someone"}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RiskSummary({
  report,
  shifts,
  onClose,
}: {
  report: RiskReport;
  shifts: Shift[];
  onClose: () => void;
}) {
  const count = (level: CalloutRisk["level"]) =>
    report.risks.filter((r) => r.level === level).length;

  if (!report.week_fixable && report.blocker) {
    return (
      <WhyPanel
        title="An earlier call-out can't be covered. Cancel it or add someone's hours."
        explanation={report.blocker}
        shifts={shifts}
        onClose={onClose}
      />
    );
  }

  if (!report.week_fixable) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        <strong>Call-out risk</strong>
        <span>
          An earlier call-out can&apos;t be covered. Cancel it or add someone&apos;s hours.
        </span>
        <button className="ml-auto text-red-700 hover:underline" onClick={onClose}>
          Hide
        </button>
      </div>
    );
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm">
      <strong>Call-out risk</strong>
      <span className="text-slate-600">Simulated {report.checked} call-outs:</span>
      <span className="text-emerald-700">{count("covered")} covered</span>
      <span className="flex items-center gap-1.5 text-amber-700">
        <span className="inline-block h-2 w-2 rounded-full bg-amber-500" />
        {count("short")} leave a position short
      </span>
      <span className="flex items-center gap-1.5 text-red-700">
        <span className="inline-block h-2 w-2 rounded-full bg-red-600" />
        {count("no_fix")} can&apos;t be fixed
      </span>
      <span className="text-slate-500">Click a red name to see why.</span>
      <button className="ml-auto text-slate-600 hover:underline" onClick={onClose}>
        Hide
      </button>
    </div>
  );
}

/** Why a gap can't be filled, laid out as a card per gap. */
function WhyPanel({
  title,
  explanation,
  shifts,
  onCallOut,
  onClose,
}: {
  title: string;
  explanation: Explanation;
  shifts: Shift[];
  onCallOut?: () => void;
  onClose: () => void;
}) {
  return (
    <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm">
      <p className="mb-3 font-medium text-red-800">{title}</p>
      <div className="flex flex-wrap gap-3">
        {explanation.gaps.map((gap) => {
          const shift = shifts.find((s) => s.id === gap.shift_id);
          const who = gap.called_out.map((p) => p.name).join(", ");
          return (
            <div
              key={`${gap.shift_id}-${gap.role}`}
              className="min-w-72 flex-1 rounded-lg border border-slate-200 bg-white px-4 py-3"
            >
              <p className="flex items-center gap-2 font-medium">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-600" />
                {who} can&apos;t be replaced
              </p>
              <p className="mb-2 ml-[18px] text-slate-500">
                {shift ? shiftName(shift) : `shift ${gap.shift_id}`} · {gap.role}
              </p>
              <div className="border-t border-slate-100 pt-2">
                {gap.candidates.length === 0 ? (
                  <p className="text-slate-600">Nobody else works {gap.role}.</p>
                ) : (
                  <>
                    <p className="mb-1 text-xs text-slate-500">Other {gap.role}s</p>
                    <table className="w-full">
                      <tbody>
                        {groupByReason(gap.candidates, shifts).map(([label, names]) => (
                          <tr key={label} className="align-top">
                            <td className="w-44 py-0.5 pr-3 text-slate-500">{label}</td>
                            <td className="py-0.5">{names.join(", ")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {explanation.together_only && (
        <p className="mt-2 text-slate-600">
          Each spot can be filled alone, but not all together.
        </p>
      )}
      <div className="mt-3 flex gap-3">
        {onCallOut && (
          <button
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-100"
            onClick={onCallOut}
          >
            Call out anyway
          </button>
        )}
        <button className="px-2 py-1.5 text-slate-600 hover:underline" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/** Candidates grouped by a short reason, keeping the API's order. */
function groupByReason(candidates: Candidate[], shifts: Shift[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const candidate of candidates) {
    const label = reasonLabel(candidate, shifts);
    groups.set(label, [...(groups.get(label) ?? []), candidate.name]);
  }
  return [...groups.entries()];
}

function reasonLabel(candidate: Candidate, shifts: Shift[]): string {
  const other = shifts.find((s) => s.id === candidate.other_shift_id);
  const otherName = other ? shiftName(other) : "another shift";
  switch (candidate.reason) {
    case "on_shift":
      return `On this shift as ${candidate.other_role}`;
    case "busy":
      return `Working ${otherName}`;
    case "rest":
      return `Needs rest (works ${otherName})`;
    case "max_hours":
      return "At max hours";
    case "your_rule":
      return `Your rule: "${candidate.rule}"`;
    case "unavailable":
      return "Not available";
    default:
      return "Free on their own";
  }
}

function CalloutList({
  callouts,
  shifts,
  published,
  onCancel,
}: {
  callouts: Callout[];
  shifts: Shift[];
  published: Schedule | null;
  onCancel?: (callout: Callout) => void;
}) {
  const names = published ? nameLookup(published) : new Map<number, string>();

  return (
    <div className="mb-4 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm">
      <strong className="mr-3">Call-outs this week</strong>
      <ul className="mt-1 space-y-1">
        {callouts.map((callout) => {
          const shift = shifts.find((s) => s.id === callout.shift_id);
          return (
            <li key={callout.id} className="flex items-center gap-3">
              <span>
                {names.get(callout.employee_id) ?? `#${callout.employee_id}`} ·{" "}
                {shift ? shiftName(shift) : `shift ${callout.shift_id}`}
                {callout.rest_of_day && <span className="text-slate-500"> (rest of day)</span>}
                {callout.note && <span className="text-slate-500"> · {callout.note}</span>}
              </span>
              {onCancel && (
                <button
                  className="text-slate-600 hover:text-red-700 hover:underline"
                  onClick={() => onCancel(callout)}
                >
                  Cancel
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function lockedLookup(locks: Lock[]): Set<string> {
  return new Set(locks.filter((l) => l.kind === "must_work").map((l) => `${l.shift_id}-${l.employee_id}`));
}

function riskLookup(report: RiskReport): RiskLookup {
  return new Map(report.risks.map((r) => [`${r.shift_id}-${r.employee_id}`, r]));
}

function riskBackground(risk: CalloutRisk | undefined): string {
  if (risk?.level === "no_fix") return "bg-red-50 text-red-800";
  if (risk?.level === "short") return "bg-amber-50 text-amber-900";
  return "";
}

function riskTitle(name: string, risk: CalloutRisk | undefined): string {
  if (!risk) return "Record a call-out";
  if (risk.level === "no_fix") {
    return `No cover if ${name} calls out.`;
  }
  if (risk.level === "short") {
    return `If ${name} calls out: ${spots(risk.extra_missing ?? 0)}`;
  }
  return `If ${name} calls out: covered with ${risk.changes} change${risk.changes === 1 ? "" : "s"}`;
}

// Small pieces

function Banner({
  tone,
  children,
}: {
  tone: "red" | "green" | "slate";
  children: React.ReactNode;
}) {
  const colours = {
    red: "border-red-200 bg-red-50 text-red-800",
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
    slate: "border-slate-200 bg-white text-slate-700",
  };
  return <p className={`mb-4 rounded-md border px-4 py-3 text-sm ${colours[tone]}`}>{children}</p>;
}

function Badge({
  tone,
  children,
}: {
  tone: "green" | "amber" | "slate";
  children: React.ReactNode;
}) {
  const colours = {
    green: "bg-emerald-50 text-emerald-800 border-emerald-200",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    slate: "bg-slate-100 text-slate-700 border-slate-200",
  };
  return (
    <span className={`rounded-full border px-2.5 py-0.5 text-[13px] font-semibold ${colours[tone]}`}>
      {children}
    </span>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <p className="rounded-lg border border-dashed border-slate-300 p-10 text-center text-slate-500">
      {text}
    </p>
  );
}

// Helpers

function totalMissing(schedule: Schedule): number {
  return schedule.shortages.reduce((total, s) => total + s.missing, 0);
}

/** Employee names from the schedules, so removed people can still be named. */
function nameLookup(...schedules: Schedule[]): Map<number, string> {
  const names = new Map<number, string>();
  for (const schedule of schedules) {
    for (const a of schedule.assignments) names.set(a.employee_id, a.employee_name);
  }
  return names;
}

/** "No schedule is possible: Tue 24 breakfast (07:00–11:00) needs 1 server, but nobody … */
function blockerMessage(blockers: Blocker[], shifts: Shift[]): string {
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const parts = blockers.slice(0, 3).map((b) => {
    const shift = byId.get(b.shift_id);
    const where = shift
      ? `${shiftName(shift)} (${showTime(shift.local_start)}–${showTime(shift.local_end)})`
      : "A shift";
    const free =
      b.available === 0
        ? "none is free"
        : `only ${b.available} ${b.available === 1 ? "is" : "are"} free`;
    return `${where} needs ${b.needed} ${b.role}${b.needed === 1 ? "" : "s"}; ${free}`;
  });
  const more = blockers.length > 3 ? ` (and ${blockers.length - 3} more)` : "";
  return (
    `${parts.join(". ")}${more}. ` +
    "Add hours on the Team page or lower the minimum."
  );
}

function shiftName(shift: Shift): string {
  const start = shift.local_start.slice(0, 5);
  return `${formatDay(shift.local_date)} ${shift.label ?? slotName(start).toLowerCase()}`;
}

type Slot = { key: string; name: string; start: string; end: string };

function slotKey(shift: Shift): string {
  return `${shift.local_start}-${shift.local_end}`;
}

/** The distinct shift times in the week (lunch, dinner, late close), earliest first. */
function uniqueSlots(shifts: Shift[]): Slot[] {
  const slots = new Map<string, Slot>();
  for (const shift of shifts) {
    const key = slotKey(shift);
    if (!slots.has(key)) {
      const start = shift.local_start.slice(0, 5);
      slots.set(key, {
        key,
        name: shift.label ?? slotName(start),
        start,
        end: shift.local_end.slice(0, 5),
      });
    }
  }
  return [...slots.values()].sort((a, b) => a.start.localeCompare(b.start));
}

function slotName(start: string): string {
  const hour = Number(start.slice(0, 2));
  if (hour < 11) return "Breakfast";
  if (hour < 15) return "Lunch";
  if (hour < 22) return "Dinner";
  return "Late close";
}
