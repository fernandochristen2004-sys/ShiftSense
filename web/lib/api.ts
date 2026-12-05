// Talks to the ShiftSense API. Types mirror api/stored_schemas.py,
// api/staff_schemas.py and api/shift_schemas.py.

// Through the dashboard's own /api proxy (next.config.ts), so the login cookie
// is sent with every request.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "/api";

export type User = {
  id: number;
  email: string | null;
  is_guest: boolean;
  name: string | null; // first and last name, when set
  photo_version: string | null; // changes with the photo; null = none
};

/** Your own details (My account). Phones include their country code. */
export type Profile = {
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  mobile: string | null;
  home_phone: string | null;
  birth_date: string | null; // "2004-05-01"
  pronouns: string | null;
  employee_number: string | null;
  language: string;
  emergency_name: string | null;
  emergency_phone: string | null;
  visible_to_team: boolean;
};

/** Hours each person works in a week: from the published schedule, else the newest draft. */
export type WeekHours = {
  source: "published" | "draft" | null;
  hours: { employee_id: number; hours: number }[];
};

export type Restaurant = {
  id: number;
  name: string;
  timezone: string;
  is_demo: boolean;
  logo_version: string | null; // changes with the logo; null = none
};

export type Requirement = { role: string; count: number; min_count: number };

export type Shift = {
  id: number;
  label: string | null;
  starts_at: string;
  ends_at: string;
  local_date: string; // "2026-11-23", restaurant time
  local_start: string; // "11:00:00"
  local_end: string;
  requirements: Requirement[];
};

export type Shortage = { shift_id: number; role: string; missing: number };

export type Assignment = {
  shift_id: number;
  role: string;
  employee_id: number;
  employee_name: string;
};

export type Change = {
  shift_id: number;
  employee_id: number;
  before_role: string | null;
  after_role: string | null;
};

export type Schedule = {
  id: number;
  revision_number: number;
  status: "draft" | "published" | "archived";
  row_version: number;
  based_on_id: number | null;
  fully_covered: boolean | null;
  shortages: Shortage[];
  assignment_changes: number | null;
  published_at: string | null;
  restored_from?: number | null;
  assignments: Assignment[];
  changes: Change[] | null;
};

/** An error from the API, with the code the backend sends (not_found, stale, ...). */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError(0, "offline", "Can't reach ShiftSense. Check your connection.");
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = body?.detail;
    if (detail && typeof detail === "object" && "code" in detail) {
      throw new ApiError(response.status, detail.code, detail.message);
    }
    if (response.status >= 500) {
      throw new ApiError(
        response.status,
        "server",
        "ShiftSense didn't answer in time. The server may be starting up: try again in a minute.",
      );
    }
    throw new ApiError(response.status, "error", `Request failed (${response.status}).`);
  }
  if (response.status === 204) return undefined as T; // no content
  return response.json() as Promise<T>;
}

/** No answer or a server error: worth retrying, the session may be fine. */
export function serverDown(e: ApiError): boolean {
  return e.status === 0 || e.status >= 500;
}

/** Why a call-out can't be covered: one entry per gap nobody can fill. */
export type Explanation = {
  summary: string;
  together_only: boolean; // everyone's free on their own, just not all at once
  gaps: {
    shift_id: number;
    role: string;
    called_out: { employee_id: number; name: string }[];
    candidates: Candidate[]; // easiest to act on first
  }[];
};

export type Candidate = {
  employee_id: number;
  name: string;
  reason: "on_shift" | "busy" | "rest" | "max_hours" | "your_rule" | "unavailable" | null; // null = free
  other_shift_id: number | null;
  other_role: string | null;
  worked_hours: number | null;
  max_hours: number | null;
  rule: string | null; // your_rule: the manager's own rule, as a sentence
};

/** One complete way to cover a call-out (not saved until chosen). */
export type RepairOption = {
  cover: { employee_id: number; name: string } | null; // null = leave the spot empty
  extra_missing: number;
  changes: number;
  fairness_change_hours: number; // negative = fairer
  cover_week_hours: number | null;
  cover_max_hours: number | null;
  cover_same_day_shift_ids: number[];
  change_list: Change[];
  assignments: Assignment[];
  shortages: Shortage[];
};

export type OptionsReport = {
  shift_id: number;
  role: string;
  options: RepairOption[]; // best first
  why: Explanation | null; // when nobody can fill the spot
};

export type Callout = {
  id: number;
  shift_id: number;
  employee_id: number;
  rest_of_day: boolean;
  note: string | null;
  reported_at: string;
};

/** A draft from the engine. `schedule` is null when no schedule was possible. */
export type DraftResult = {
  status: string;
  conflicts: string[];
  schedule: Schedule | null;
  explanation: Explanation | null; // why the call-outs can't be covered
  blockers: Blocker[]; // when nothing was found: shift roles too few people can work
};

/** A manager's lock: always on this shift (in a role), or never on it. */
export type Lock = {
  id: number;
  shift_id: number;
  employee_id: number;
  employee_name: string;
  role: string | null; // must_work only
  kind: "must_work" | "must_not_work";
};

/** A shift role that can't reach its minimum. */
export type Blocker = { shift_id: number; role: string; needed: number; available: number };

export type CalloutRisk = {
  shift_id: number;
  employee_id: number;
  employee_name: string;
  role: string;
  level: "covered" | "short" | "no_fix";
  extra_missing: number | null;
  changes: number | null;
  why: Explanation | null; // why no repair exists
};

export type RiskReport = {
  schedule_id: number;
  week_fixable: boolean;
  blocker: Explanation | null;
  baseline_missing: number;
  checked: number;
  at_risk: number;
  risks: CalloutRisk[];
};

// Staff

export type Skill = { id: number; name: string };

export type Employee = {
  id: number;
  display_name: string;
  status: "active" | "inactive";
  max_hours: number;
  target_hours: number | null;
  skills: string[];
  employee_number: string | null;
  phone: string | null;
  weekdays: number[]; // 0 = Monday; days with weekly hours set
  photo_version: string | null; // changes with the photo; null = none
};

export type EmployeeIn = {
  display_name: string;
  max_hours: number;
  target_hours: number | null;
  skills: string[];
  employee_number: string | null;
  phone: string | null;
};

/** Times are "HH:MM" going in; the API sends back "HH:MM:SS". */
export type WeeklyRule = { weekday: number; start_time: string; end_time: string };
export type TimeWindow = { start_time: string; end_time: string };
export type DateException = {
  date: string;
  available: boolean; // false = off all day
  intervals: TimeWindow[];
  note: string | null;
};
export type Availability = {
  employee_id: number;
  weekly: WeeklyRule[];
  exceptions: DateException[];
};

// Starting out

export type RestaurantIn = { name: string; timezone: string; roles: string[] };

/** A saved week of shift needs. */
export type Template = { id: number; name: string; shift_count: number; created_at: string };

// Shifts

export type ShiftIn = {
  local_date: string;
  start_time: string; // "07:00"; an earlier end means the next day
  end_time: string;
  label: string | null;
  requirements: { role: string; count: number; min_count: number | null }[];
};

// Importing shifts from a photo or PDF (api/import_schemas.py)

/** One role in one shift, as the AI read it. null = couldn't be read. */
export type ImportedRow = {
  day: number | null; // 0 = Monday
  start_time: string | null; // "11:00:00"; an earlier end means the next day
  end_time: string | null;
  label: string | null;
  role: string | null; // one of the restaurant's roles
  role_written: string | null; // as the document wrote it
  count: number | null;
  names: string[];
  problems: string[]; // empty = read cleanly
};

export type ImportReading = {
  import_id: number;
  file_name: string;
  rows: ImportedRow[];
  new_people: { name: string; roles: string[] }[];
  new_roles: string[];
};

export type ImportedShiftIn = {
  weekday: number;
  start_time: string;
  end_time: string;
  label: string | null;
  requirements: { role: string; count: number; min_count: number; people: string[] }[];
};

export type Unplaced = { shift_id: number; role: string; name: string; reason: string };

export type SavedImport = {
  shifts: Shift[];
  roles_added: string[];
  staff_added: string[];
  schedule_id: number | null; // the draft with the named people, if any
  placed: number;
  unplaced: Unplaced[];
  not_saved: string | null;
};

// Settings, rules and your account (api/settings.py, api/auth.py)

export type Role = { id: number; name: string; in_use: boolean };

export type Settings = {
  name: string;
  timezone: string;
  timezone_locked: boolean; // shifts exist, so the timezone can't change
  roles: Role[];
  country: string | null; // "LK"
  logo_version: string | null;
};

export type Rules = {
  rest_enabled: boolean;
  rest_hours: number;
  split_shifts: boolean;
  split_break_hours: number;
  split_span_hours: number;
  fair_hours: boolean;
  allow_empty_seats: boolean;
  default_max_hours: number; // weekly hours new people start with
};

export type RuleKind = "never_together" | "max_shifts" | "max_consecutive_days" | "max_days_per_week";

/** What a manager picks to make one of their own rules (null employee = everyone). */
export type CustomRuleIn = {
  kind: RuleKind;
  employee_id: number | null;
  other_employee_id: number | null;
  label: string | null;
  limit: number | null;
  enabled: boolean;
};

export type CustomRule = CustomRuleIn & {
  id: number;
  text: string; // the rule as a sentence
  paused_because: string | null; // e.g. "Omar has left"
};

/** An upcoming shift that already breaks a rule. */
export type Clash = {
  week_start: string;
  shift_id: number;
  shift_text: string; // "Tue 1 Dec, Dinner"
  message: string;
  status: "published" | "draft";
};

/** One saved version of a week: a draft, the published one, or an older one. */
export type ScheduleSummary = {
  id: number;
  revision_number: number;
  status: "draft" | "published" | "archived";
  based_on_id: number | null;
  solver_status: string | null;
  fully_covered: boolean | null;
  shortages: Shortage[];
  assignment_changes: number | null;
  created_at: string;
  restored_from?: number | null; // the version number this one brought back
};

function post<T>(path: string, body: unknown = {}): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body) });
}

function send<T>(method: "PUT" | "PATCH", path: string, body: unknown): Promise<T> {
  return request<T>(path, { method, body: JSON.stringify(body) });
}

export const api = {
  restaurants: () => request<Restaurant[]>("/restaurants"),
  shifts: (restaurantId: number, week: string) =>
    request<Shift[]>(`/restaurants/${restaurantId}/weeks/${week}/shifts`),
  published: (restaurantId: number, week: string) =>
    request<Schedule>(`/restaurants/${restaurantId}/weeks/${week}/published`),

  risk: (restaurantId: number, week: string) =>
    request<RiskReport>(`/restaurants/${restaurantId}/weeks/${week}/risk`),

  callouts: (restaurantId: number, week: string) =>
    request<Callout[]>(`/restaurants/${restaurantId}/weeks/${week}/callouts`),

  locks: (restaurantId: number, week: string) =>
    request<Lock[]>(`/restaurants/${restaurantId}/weeks/${week}/locks`),

  /** Lock someone on a shift (in a role) or off it. Replaces their old lock there. */
  addLock: (
    restaurantId: number,
    body: { shift_id: number; employee_id: number; kind: Lock["kind"]; role?: string },
  ) => post<Lock>(`/restaurants/${restaurantId}/locks`, body),

  removeLock: (restaurantId: number, lockId: number) =>
    request<void>(`/restaurants/${restaurantId}/locks/${lockId}`, { method: "DELETE" }),

  cancelCallout: (restaurantId: number, calloutId: number) =>
    request<void>(`/restaurants/${restaurantId}/callouts/${calloutId}`, { method: "DELETE" }),

  callOut: (
    restaurantId: number,
    body: { shift_id: number; employee_id: number; rest_of_day: boolean; note?: string },
  ) => post<Callout>(`/restaurants/${restaurantId}/callouts`, body),

  repairOptions: (restaurantId: number, week: string, shiftId: number, employeeId: number) =>
    post<OptionsReport>(`/restaurants/${restaurantId}/weeks/${week}/repair-options`, {
      shift_id: shiftId,
      employee_id: employeeId,
    }),

  /** Save a repair as a draft; with `cover`, the chosen option from repairOptions. */
  repair: (
    restaurantId: number,
    week: string,
    cover?: { shift_id: number; role: string; employee_id: number } | null,
  ) =>
    post<DraftResult>(`/restaurants/${restaurantId}/weeks/${week}/repair`, {
      deterministic: true,
      cover: cover ?? null,
    }),

  /** A fresh draft for the week, ignoring what's published. */
  draft: (restaurantId: number, week: string) =>
    post<DraftResult>(`/restaurants/${restaurantId}/weeks/${week}/drafts`, { deterministic: true }),

  // Importing from a photo or PDF: the file itself is the request body.
  readImport: (restaurantId: number, file: Blob, fileName: string) =>
    request<ImportReading>(
      `/restaurants/${restaurantId}/imports?file_name=${encodeURIComponent(fileName)}`,
      { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } },
    ),
  saveImport: (
    restaurantId: number,
    importId: number,
    body: {
      week_start: string;
      shifts: ImportedShiftIn[];
      new_roles: string[];
      new_staff: { name: string; roles: string[] }[];
    },
  ) => post<SavedImport>(`/restaurants/${restaurantId}/imports/${importId}/save`, body),
  schedule: (restaurantId: number, scheduleId: number) =>
    request<Schedule>(`/restaurants/${restaurantId}/schedules/${scheduleId}`),
  /** Fill a draft's empty seats, keeping everyone already in it. */
  fillDraft: (restaurantId: number, scheduleId: number) =>
    post<DraftResult>(`/restaurants/${restaurantId}/schedules/${scheduleId}/fill`, {
      deterministic: true,
    }),

  /** Bring back an older version as a draft, changed only where it no longer fits. */
  restoreVersion: (restaurantId: number, scheduleId: number) =>
    post<DraftResult>(`/restaurants/${restaurantId}/schedules/${scheduleId}/restore`),
  publish: (restaurantId: number, schedule: Schedule, acceptShortages: boolean) =>
    post<Schedule>(`/restaurants/${restaurantId}/schedules/${schedule.id}/publish`, {
      expected_row_version: schedule.row_version,
      accept_shortages: acceptShortages,
    }),

  // Staff
  skills: (restaurantId: number) => request<Skill[]>(`/restaurants/${restaurantId}/skills`),
  addSkill: (restaurantId: number, name: string) =>
    post<Skill>(`/restaurants/${restaurantId}/skills`, { name }),

  employees: (restaurantId: number, includeInactive = false) =>
    request<Employee[]>(
      `/restaurants/${restaurantId}/employees?include_inactive=${includeInactive}`,
    ),
  addEmployee: (restaurantId: number, body: EmployeeIn) =>
    post<Employee>(`/restaurants/${restaurantId}/employees`, body),
  updateEmployee: (
    restaurantId: number,
    employeeId: number,
    body: Partial<EmployeeIn> & { status?: Employee["status"] },
  ) => send<Employee>("PATCH", `/restaurants/${restaurantId}/employees/${employeeId}`, body),

  availability: (restaurantId: number, employeeId: number) =>
    request<Availability>(`/restaurants/${restaurantId}/employees/${employeeId}/availability`),
  setWeekly: (restaurantId: number, employeeId: number, rules: WeeklyRule[]) =>
    send<Availability>(
      "PUT",
      `/restaurants/${restaurantId}/employees/${employeeId}/availability/weekly`,
      { rules },
    ),
  setException: (
    restaurantId: number,
    employeeId: number,
    date: string,
    body: { available: boolean; intervals: TimeWindow[]; note: string | null },
  ) =>
    send<Availability>(
      "PUT",
      `/restaurants/${restaurantId}/employees/${employeeId}/availability/exceptions/${date}`,
      body,
    ),
  removeException: (restaurantId: number, employeeId: number, date: string) =>
    request<void>(
      `/restaurants/${restaurantId}/employees/${employeeId}/availability/exceptions/${date}`,
      { method: "DELETE" },
    ),

  // Shifts
  addShift: (restaurantId: number, body: ShiftIn) =>
    post<Shift>(`/restaurants/${restaurantId}/shifts`, body),
  updateShift: (restaurantId: number, shiftId: number, body: Partial<ShiftIn>) =>
    send<Shift>("PATCH", `/restaurants/${restaurantId}/shifts/${shiftId}`, body),
  deleteShift: (restaurantId: number, shiftId: number) =>
    request<void>(`/restaurants/${restaurantId}/shifts/${shiftId}`, { method: "DELETE" }),

  // Starting out
  createRestaurant: (body: RestaurantIn) => post<Restaurant>("/restaurants", body),
  /** The one demo bistro (made the first time); reset = a fresh copy. */
  openDemo: (reset = false) => post<Restaurant>(`/restaurants/demo?reset=${reset}`),

  copyShifts: (restaurantId: number, week: string, fromWeek: string) =>
    post<Shift[]>(`/restaurants/${restaurantId}/weeks/${week}/copy-shifts`, {
      from_week: fromWeek,
    }),
  templates: (restaurantId: number) =>
    request<Template[]>(`/restaurants/${restaurantId}/templates`),
  saveTemplate: (restaurantId: number, name: string, week: string) =>
    post<Template>(`/restaurants/${restaurantId}/templates`, { name, week_start: week }),
  applyTemplate: (restaurantId: number, week: string, templateId: number) =>
    post<Shift[]>(`/restaurants/${restaurantId}/weeks/${week}/apply-template`, {
      template_id: templateId,
    }),
  deleteTemplate: (restaurantId: number, templateId: number) =>
    request<void>(`/restaurants/${restaurantId}/templates/${templateId}`, { method: "DELETE" }),

  renameTemplate: (restaurantId: number, templateId: number, name: string) =>
    send<Template>("PATCH", `/restaurants/${restaurantId}/templates/${templateId}`, { name }),

  // Settings and rules
  settings: (restaurantId: number) => request<Settings>(`/restaurants/${restaurantId}/settings`),
  updateRestaurant: (
    restaurantId: number,
    body: { name?: string; timezone?: string; country?: string | null },
  ) =>
    send<Restaurant>("PATCH", `/restaurants/${restaurantId}`, body),
  renameRole: (restaurantId: number, roleId: number, name: string) =>
    send<Role>("PATCH", `/restaurants/${restaurantId}/skills/${roleId}`, { name }),
  deleteRole: (restaurantId: number, roleId: number) =>
    request<void>(`/restaurants/${restaurantId}/skills/${roleId}`, { method: "DELETE" }),
  rules: (restaurantId: number) => request<Rules>(`/restaurants/${restaurantId}/rules`),
  customRules: (restaurantId: number) =>
    request<{ rules: CustomRule[]; labels: string[] }>(`/restaurants/${restaurantId}/custom-rules`),
  addCustomRule: (restaurantId: number, rule: CustomRuleIn) =>
    post<{ rule: CustomRule; clashes: Clash[] }>(`/restaurants/${restaurantId}/custom-rules`, rule),
  changeCustomRule: (restaurantId: number, ruleId: number, rule: CustomRuleIn) =>
    send<{ rule: CustomRule; clashes: Clash[] }>(
      "PUT",
      `/restaurants/${restaurantId}/custom-rules/${ruleId}`,
      rule,
    ),
  deleteCustomRule: (restaurantId: number, ruleId: number) =>
    request<void>(`/restaurants/${restaurantId}/custom-rules/${ruleId}`, { method: "DELETE" }),
  saveRules: (restaurantId: number, rules: Rules) =>
    send<Rules>("PUT", `/restaurants/${restaurantId}/rules`, rules),
  /** Every saved version of a week, newest first. */
  deleteVersion: (restaurantId: number, scheduleId: number) =>
    request<{ deleted: number }>(`/restaurants/${restaurantId}/schedules/${scheduleId}`, {
      method: "DELETE",
    }),
  deleteWeekHistory: (restaurantId: number, week: string) =>
    request<{ deleted: number }>(`/restaurants/${restaurantId}/weeks/${week}/schedules`, {
      method: "DELETE",
    }),
  weekHours: (restaurantId: number, week: string) =>
    request<WeekHours>(`/restaurants/${restaurantId}/weeks/${week}/hours`),
  schedules: (restaurantId: number, week: string) =>
    request<ScheduleSummary[]>(`/restaurants/${restaurantId}/weeks/${week}/schedules`),

  // Accounts
  me: () => request<User>("/auth/me"),
  profile: () => request<Profile>("/auth/me/profile"),
  updateProfile: (changes: Partial<Omit<Profile, "email">>) =>
    send<Profile>("PATCH", "/auth/me/profile", changes),
  changePassword: (currentPassword: string, newPassword: string) =>
    post<void>("/auth/password", {
      current_password: currentPassword,
      new_password: newPassword,
    }),
  deleteAccount: (password: string | null) =>
    post<void>("/auth/delete-account", { password }),
  signUp: (email: string, password: string) => post<User>("/auth/signup", { email, password }),
  logIn: (email: string, password: string) => post<User>("/auth/login", { email, password }),
  guest: () => post<User>("/auth/guest"),
  logOut: () => post<void>("/auth/logout"),

  // Pictures: the body is the picture itself
  uploadLogo: (restaurantId: number, picture: Blob) =>
    putPicture(`/restaurants/${restaurantId}/logo`, picture),
  removeLogo: (restaurantId: number) => request<void>(`/restaurants/${restaurantId}/logo`, { method: "DELETE" }),
  uploadPhoto: (restaurantId: number, employeeId: number, picture: Blob) =>
    putPicture(`/restaurants/${restaurantId}/employees/${employeeId}/photo`, picture),
  removePhoto: (restaurantId: number, employeeId: number) =>
    request<void>(`/restaurants/${restaurantId}/employees/${employeeId}/photo`, {
      method: "DELETE",
    }),
  uploadMyPhoto: (picture: Blob) => putPicture("/auth/me/photo", picture),
  removeMyPhoto: () => request<void>("/auth/me/photo", { method: "DELETE" }),
};

function putPicture(path: string, picture: Blob) {
  return request<{ version: string }>(path, {
    method: "PUT",
    body: picture,
    headers: { "Content-Type": "application/octet-stream" },
  });
}

/** Where a picture can be shown from, or null when there's none. */
export const pictureUrl = {
  logo: (restaurantId: number, version: string | null) =>
    version ? `${API_URL}/restaurants/${restaurantId}/logo?v=${version}` : null,
  photo: (restaurantId: number, employeeId: number, version: string | null) =>
    version
      ? `${API_URL}/restaurants/${restaurantId}/employees/${employeeId}/photo?v=${version}`
      : null,
  me: (version: string | null) => (version ? `${API_URL}/auth/me/photo?v=${version}` : null),
};
