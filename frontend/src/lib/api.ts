import { fetchWithSession } from "@/lib/session-fetch";
import { PLATFORM_CURRENCY } from './currency';

export type Account = {
  id?: string;
  _id?: string;
  name?: string;
  email?: string;
  role?: string;
  status?: string;
  createdAt?: string;
  mustChangePassword?: boolean;
};
export type CurrentUser = {
  id?: string;
  name: string;
  email: string;
  role: string;
  status?: string;
  phone?: string | null;
  preferredCurrency?: string;
  mustChangePassword?: boolean;
  assignedAirline?: string | null;
  assignedHotel?: string | null;
};
export type UserProfile = Pick<
  CurrentUser,
  | "id"
  | "name"
  | "email"
  | "role"
  | "status"
  | "phone"
  | "preferredCurrency"
  | "assignedAirline"
  | "assignedHotel"
> & { createdAt?: string; emailVerified?: boolean };
export type Provider = {
  id?: string;
  _id?: string;
  type: "airline" | "hotel";
  name: string;
  code?: string;
  city?: string;
  isActive?: boolean;
  moderatorCount?: number;
};
export type Booking = {
  id?: string;
  _id?: string;
  type: "flight" | "hotel";
  reference?: string;
  userId?: string;
  userName?: string;
  userEmail?: string;
  createdAt?: string;
  total?: number;
  amount?: number;
  currency?: string;
  status?: string;
};
export type Report = {
  id?: string;
  _id?: string;
  targetType?: string;
  targetId?: string;
  reason?: string;
  description?: string;
  status?: string;
  createdAt?: string;
  reporterName?: string;
};
export type AuditEntry = {
  id?: string;
  _id?: string;
  action?: string;
  actorId?: string;
  actorName?: string;
  actorEmail?: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
  createdAt?: string;
};
export type Notice = {
  id?: string;
  _id?: string;
  type?: string;
  title?: string;
  message?: string;
  read?: boolean;
};
export type ReferenceCity = {
  cityId: string;
  name: string;
  countryCode: string;
};
export type PageResult<T> = {
  items: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};
export type ProviderAnalyticsItem = {
  providerId: string;
  name: string;
  type: 'airline' | 'hotel';
  isActive: boolean;
  bookingCount: number;
  grossRevenueByCurrency: Record<string, number>;
};
export type ProviderAnalytics = { from: string | null; to: string | null; generatedAt: string; items: ProviderAnalyticsItem[] };
type Snapshot = PageResult<Account> & {
  accounts: Account[];
  accountTotal: number;
  activeAccountTotal: number;
  accountPages: number;
  providers: Provider[];
  providerTotal: number;
  activeProviderTotal: number;
  bookings: Booking[];
  bookingTotal: number;
  reports: Report[];
  reportTotal: number;
  reportCounts: Record<string, number>;
  openReportTotal: number;
  audit: AuditEntry[];
  auditTotal: number;
  notifications: Notice[];
  unreadNotifications: number;
  currentUser?: { name?: string; email?: string };
};

export const demoMode = process.env.NEXT_PUBLIC_API_MODE === "demo";
const base = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001/api"
).replace(/\/$/, "");
const demoAccounts: Account[] = [
  {
    id: "u-1001",
    name: "Mariam Hassan",
    email: "mariam.hassan@example.com",
    role: "tourist",
    status: "active",
    createdAt: "2026-10-14T10:30:00Z",
  },
  {
    id: "u-1002",
    name: "Omar Nabil",
    email: "omar.nabil@example.com",
    role: "airline_moderator",
    status: "active",
    createdAt: "2026-10-12T12:00:00Z",
  },
  {
    id: "u-1003",
    name: "Laila Samy",
    email: "laila.samy@example.com",
    role: "tourist",
    status: "suspended",
    createdAt: "2026-10-09T08:30:00Z",
  },
  {
    id: "u-1004",
    name: "Youssef Adel",
    email: "youssef.adel@example.com",
    role: "hotel_moderator",
    status: "active",
    createdAt: "2026-10-08T14:10:00Z",
  },
  {
    id: "u-1005",
    name: "Nour El Din",
    email: "nour@example.com",
    role: "tourist",
    status: "active",
    createdAt: "2026-10-02T11:00:00Z",
  },
  {
    id: "u-1006",
    name: "Salma Fathy",
    email: "salma.fathy@example.com",
    role: "tourist",
    status: "active",
    createdAt: "2026-09-27T11:00:00Z",
  },
  {
    id: "u-1007",
    name: "Karim Fawzy",
    email: "karim.fawzy@example.com",
    role: "tourist",
    status: "active",
    createdAt: "2026-09-23T09:40:00Z",
  },
  {
    id: "u-1008",
    name: "Dina Ashraf",
    email: "dina.ashraf@example.com",
    role: "tourist",
    status: "deactivated",
    createdAt: "2026-09-18T13:30:00Z",
  },
  {
    id: "u-1009",
    name: "Hany Mahmoud",
    email: "hany.mahmoud@example.com",
    role: "airline_moderator",
    status: "active",
    createdAt: "2026-09-14T10:00:00Z",
  },
  {
    id: "u-1010",
    name: "Farah Tarek",
    email: "farah.tarek@example.com",
    role: "tourist",
    status: "active",
    createdAt: "2026-09-11T16:00:00Z",
  },
  {
    id: "u-1011",
    name: "Amr Khaled",
    email: "amr.khaled@example.com",
    role: "tourist",
    status: "active",
    createdAt: "2026-09-04T16:00:00Z",
  },
  {
    id: "u-1012",
    name: "Mona Wael",
    email: "mona.wael@example.com",
    role: "hotel_moderator",
    status: "active",
    createdAt: "2026-08-28T16:00:00Z",
  },
];
const demoProviders: Provider[] = [
  {
    id: "66f000000000000000000001",
    type: "airline",
    name: "EgyptAir",
    code: "MS",
    isActive: true,
    moderatorCount: 3,
  },
  {
    id: "66f000000000000000000002",
    type: "airline",
    name: "Nile Wings",
    code: "NW",
    isActive: true,
    moderatorCount: 1,
  },
  {
    id: "66f000000000000000000003",
    type: "hotel",
    name: "The Garden Cairo",
    city: "Cairo",
    isActive: true,
    moderatorCount: 2,
  },
  {
    id: "66f000000000000000000004",
    type: "hotel",
    name: "Sea Glass Resort",
    city: "Hurghada",
    isActive: false,
    moderatorCount: 1,
  },
];

export function isDemoHotelProviderActive(name: string): boolean {
  return demoProviders.find((provider) => provider.type === "hotel" && provider.name === name)?.isActive !== false;
}

const demoBookings: Booking[] = [
  {
    id: "bk-1028",
    type: "flight",
    reference: "GIU-F8K29D",
    userName: "Mariam Hassan",
    userEmail: "mariam.hassan@example.com",
    createdAt: "2026-11-26T09:30:00Z",
    total: 428,
    currency: PLATFORM_CURRENCY,
    status: "confirmed",
  },
  {
    id: "bk-1027",
    type: "hotel",
    reference: "GIU-H3P91X",
    userName: "Omar Saeed",
    userEmail: "omar.saeed@example.com",
    createdAt: "2026-11-25T14:20:00Z",
    total: 760,
    currency: PLATFORM_CURRENCY,
    status: "confirmed",
  },
  {
    id: "bk-1026",
    type: "flight",
    reference: "GIU-F6R10A",
    userName: "Nour El Din",
    userEmail: "nour@example.com",
    createdAt: "2026-11-25T08:10:00Z",
    total: 285,
    currency: PLATFORM_CURRENCY,
    status: "pending",
  },
  {
    id: "bk-1025",
    type: "hotel",
    reference: "GIU-H1Q88Z",
    userName: "Salma Fathy",
    userEmail: "salma.fathy@example.com",
    createdAt: "2026-11-24T17:40:00Z",
    total: 520,
    currency: PLATFORM_CURRENCY,
    status: "cancelled",
  },
];
let demoReports: Report[] = [
  {
    id: "r-801",
    targetType: "post",
    targetId: "post-98018",
    reason: "inappropriate_content",
    description:
      "This post contains an image and language that do not belong on the travel community.",
    status: "pending",
    createdAt: "2026-11-26T11:20:00Z",
    reporterName: "Community member",
  },
  {
    id: "r-800",
    targetType: "comment",
    targetId: "comment-18381",
    reason: "harassment",
    description: "Repeated personal attacks in the replies.",
    status: "under_review",
    createdAt: "2026-11-25T15:05:00Z",
    reporterName: "Traveler",
  },
  {
    id: "r-799",
    targetType: "review",
    targetId: "review-98210",
    reason: "spam",
    description: "Promotional links unrelated to the stay.",
    status: "resolved",
    createdAt: "2026-11-22T10:00:00Z",
    reporterName: "Mona",
  },
];
const demoAudit: AuditEntry[] = [
  {
    id: "a-14",
    action: "PROVIDER_DEACTIVATED",
    actorName: "Platform Admin",
    targetType: "Hotel",
    targetId: "66f000000000000000000004",
    details: { name: "Sea Glass Resort" },
    createdAt: "2026-11-27T09:15:00Z",
  },
  {
    id: "a-13",
    action: "REPORT_REVIEWED",
    actorName: "Platform Admin",
    targetType: "Post",
    targetId: "post-98018",
    details: { status: "under_review" },
    createdAt: "2026-11-26T12:30:00Z",
  },
  {
    id: "a-12",
    action: "MODERATOR_CREATED",
    actorName: "Platform Admin",
    targetType: "User",
    targetId: "u-1009",
    details: { email: "hany.mahmoud@example.com" },
    createdAt: "2026-11-25T11:10:00Z",
  },
];
const demoNotifications: Notice[] = [
  {
    id: "n-30",
    type: "Report update",
    message: "A new community report is waiting for review.",
    read: false,
  },
  {
    id: "n-29",
    type: "Provider status",
    message: "Sea Glass Resort was deactivated.",
    read: false,
  },
];
type DemoAuthAccount = {
  user: UserProfile & { mustChangePassword?: boolean };
  failedAttempts: number;
  lockedUntil?: number;
};
const demoAuthAccounts: DemoAuthAccount[] = [
  {
    user: {
      id: "demo-admin",
      name: "Mariam El-Sayed",
      email: "admin@giu.edu.eg",
      role: "admin",
      status: "active",
      phone: "",
      preferredCurrency: "EGP",
    },
    failedAttempts: 0,
  },
  {
    user: {
      id: "u-1001",
      name: "Mariam Hassan",
      email: "mariam.hassan@example.com",
      role: "tourist",
      status: "active",
      phone: "",
      preferredCurrency: PLATFORM_CURRENCY,
    },
    failedAttempts: 0,
  },
  {
    user: {
      id: "u-1002",
      name: "Omar Nabil",
      email: "omar.nabil@example.com",
      role: "airline_moderator",
      status: "active",
      phone: "",
      preferredCurrency: "EGP",
      assignedAirline: "demo-airline",
    },
    failedAttempts: 0,
  },
  {
    user: {
      id: "u-1004",
      name: "Youssef Adel",
      email: "youssef.adel@example.com",
      role: "hotel_moderator",
      status: "active",
      phone: "",
      preferredCurrency: "EGP",
      assignedHotel: "demo-hotel",
    },
    failedAttempts: 0,
  },
  {
    user: {
      id: "demo-suspended",
      name: "Laila Samy",
      email: "laila.samy@example.com",
      role: "tourist",
      status: "suspended",
      phone: "",
      preferredCurrency: "EGP",
    },
    failedAttempts: 0,
  },
];
let demoSessionId: string | null = null;
const demoSessionKey = "giu:preview-session";
function getDemoSessionId() {
  if (typeof window === "undefined") return demoSessionId;
  try { return window.sessionStorage.getItem(demoSessionKey) ?? demoSessionId; }
  catch { return demoSessionId; }
}
function setDemoSessionId(id: string | null) {
  demoSessionId = id;
  if (typeof window === "undefined") return;
  try {
    if (id) window.sessionStorage.setItem(demoSessionKey, id);
    else window.sessionStorage.removeItem(demoSessionKey);
  } catch { /* In-memory preview sign-in still works if storage is unavailable. */ }
}
const demoDeactivatedIds = new Set<string>();

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetchWithSession(base, path, {
      ...init,
      credentials: "include",
      headers: { "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new Error(
      `Cannot reach the API at ${base}. Check your connection and try again.`,
    );
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.message;
    throw new ApiRequestError(
      Array.isArray(message)
        ? message.join(" · ")
        : message || `Request failed (${response.status}).`,
      response.status,
    );
  }
  return payload as T;
}
export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}
function list<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const d = data as { items?: T[]; data?: T[]; notifications?: T[] };
    return d.items ?? d.data ?? d.notifications ?? [];
  }
  return [];
}
function paginationOf(data: unknown, fallbackLimit = 10) {
  const value =
    data && typeof data === "object"
      ? (data as { pagination?: Partial<PageResult<unknown>["pagination"]> })
          .pagination
      : undefined;
  return {
    page: value?.page ?? 1,
    limit: value?.limit ?? fallbackLimit,
    total: value?.total ?? 0,
    totalPages: value?.totalPages ?? 0,
  };
}
function normalizeAccount(account: Account): Account {
  return {
    ...account,
    id:
      account.id ??
      (typeof account._id === "string"
        ? account._id
        : String(account._id ?? "")),
  };
}
function normalizeProvider(
  provider: Provider & Record<string, unknown>,
): Provider {
  return {
    ...provider,
    id: provider.id ?? String(provider._id ?? ""),
    city: String(provider.city ?? provider.cityId ?? ""),
    isActive: provider.isActive !== false,
  };
}
function normalizeBooking(booking: Booking & Record<string, unknown>): Booking {
  const user = booking.user as { name?: string; email?: string } | null;
  return {
    ...booking,
    id: booking.id ?? String(booking._id ?? ""),
    userId: String(booking.userId ?? ""),
    userName: booking.userName ?? user?.name,
    userEmail: booking.userEmail ?? user?.email,
    total: Number(
      booking.total ?? booking.totalPrice ?? booking.quotedTotal ?? 0,
    ),
    reference: booking.reference ?? String(booking.bookingReference ?? ""),
    currency: String(booking.currency ?? PLATFORM_CURRENCY),
  };
}
function normalizeReport(report: Report & Record<string, unknown>): Report {
  const reporter = report.reporterId as
    { name?: string; email?: string } | string | null;
  return {
    ...report,
    id: report.id ?? String(report._id ?? ""),
    targetId: String(report.targetId ?? ""),
    reporterName:
      typeof reporter === "object" && reporter
        ? (reporter.name ?? reporter.email)
        : undefined,
  };
}
function normalizeAudit(
  entry: AuditEntry & Record<string, unknown>,
): AuditEntry {
  const actor = entry.actor as { name?: string; email?: string } | null;
  return {
    ...entry,
    id: entry.id ?? String(entry._id ?? ""),
    actorName: entry.actorName ?? actor?.name,
    actorEmail: entry.actorEmail ?? actor?.email,
    actorId:
      typeof entry.actorId === "string"
        ? entry.actorId
        : String(entry.actorId ?? ""),
  };
}
function normalizeNotice(notice: Notice & Record<string, unknown>): Notice {
  return {
    ...notice,
    id: notice.id ?? String(notice._id ?? ""),
    title: notice.title ?? notice.type,
    message: notice.message,
    read: notice.read ?? Boolean(notice.isRead),
  };
}
const delay = () => new Promise((resolve) => window.setTimeout(resolve, 140));

export const api = {
  async requestPasswordReset(email: string) {
    if (demoMode) {
      await delay();
      return { message: "If the email is registered, password reset instructions have been sent." };
    }
    return request<{ message: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: email.trim() }),
    });
  },
  async completePasswordReset(token: string, newPassword: string) {
    if (demoMode) {
      await delay();
      throw new Error("Password reset links are available when email delivery is configured.");
    }
    return request<{ message: string }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, newPassword }),
    });
  },
  async verifyEmail(token: string) {
    if (demoMode) {
      await delay();
      throw new Error("Email verification is available when email delivery is configured.");
    }
    return request<{ message: string }>(`/auth/verify-email?token=${encodeURIComponent(token)}`);
  },
  async registerAccount(input: {
    name: string;
    email: string;
    password: string;
    acceptedTerms: true;
  }) {
    if (!demoMode)
      return request<UserProfile>("/auth/register", {
        method: "POST",
        body: JSON.stringify(input),
      });
    await delay();
    const email = input.email.trim().toLowerCase();
    if (demoAuthAccounts.some(({ user }) => user.email.toLowerCase() === email))
      throw new Error("Email is already registered");
    const user: UserProfile = {
      id: `demo-${Date.now()}`,
      name: input.name.trim(),
      email,
      role: "tourist",
      status: "active",
      phone: "",
      preferredCurrency: PLATFORM_CURRENCY,
    };
    demoAuthAccounts.push({ user, failedAttempts: 0 });
    return user;
  },
  async loginAccount(emailInput: string, password: string) {
    if (!demoMode)
      return request<{ user: CurrentUser }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: emailInput, password }),
      });
    await delay();
    const email = emailInput.trim().toLowerCase();
    const account = demoAuthAccounts.find(
      ({ user }) => user.email.toLowerCase() === email,
    );
    if (account?.user.status === "suspended")
      throw new Error(
        "Your account has been suspended. Please contact the administrator.",
      );
    if (
      account?.user.status === "deactivated" ||
      (account && demoDeactivatedIds.has(account.user.id ?? ""))
    )
      throw new Error("This account is no longer active.");
    if (account?.lockedUntil && account.lockedUntil > Date.now())
      throw new Error(
        "Too many failed login attempts. Try again in 15 minutes.",
      );
    if (!account || !password.trim() || password === "wrong-demo-password") {
      if (account && ++account.failedAttempts >= 5) {
        account.failedAttempts = 0;
        account.lockedUntil = Date.now() + 15 * 60 * 1000;
        throw new Error(
          "Too many failed login attempts. Try again in 15 minutes.",
        );
      }
      throw new Error("Invalid email or password");
    }
    account.failedAttempts = 0;
    account.lockedUntil = undefined;
    setDemoSessionId(account.user.id ?? null);
    return { user: { ...account.user } };
  },
  async logoutAccount() {
    if (!demoMode)
      return request<{ message: string }>("/auth/logout", { method: "POST" });
    await delay();
    setDemoSessionId(null);
    return { message: "Logged out successfully." };
  },
  async currentUser(): Promise<CurrentUser> {
    if (!demoMode) {
      const payload = await request<{ user?: CurrentUser } & CurrentUser>(
        "/auth/me",
      );
      return payload.user ?? payload;
    }
    await delay();
    const account = demoAuthAccounts.find(
      ({ user }) => user.id === getDemoSessionId(),
    );
    if (!account || demoDeactivatedIds.has(account.user.id ?? ""))
      throw new Error(
        "Authentication required. Your session may have expired.",
      );
    return { ...account.user };
  },
  async myProfile(): Promise<UserProfile> {
    if (!demoMode) return request<UserProfile>("/users/me");
    const user = await api.currentUser();
    return user;
  },
  async updateMyProfile(input: {
    name: string;
    phone: string;
    preferredCurrency: string;
  }): Promise<UserProfile> {
    if (!demoMode)
      return request<UserProfile>("/users/me", {
        method: "PATCH",
        body: JSON.stringify({ ...input, phone: input.phone.trim() || null }),
      });
    await delay();
    const account = demoAuthAccounts.find(
      ({ user }) => user.id === getDemoSessionId(),
    );
    if (!account)
      throw new Error(
        "Authentication required. Your session may have expired.",
      );
    Object.assign(account.user, input);
    return { ...account.user };
  },
  async changeMyPassword(currentPassword: string, newPassword: string) {
    if (!demoMode)
      return request<{ message: string }>("/auth/change-password", {
        method: "PATCH",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    await delay();
    const account = demoAuthAccounts.find(
      ({ user }) => user.id === getDemoSessionId(),
    );
    if (!account)
      throw new Error(
        "Authentication required. Your session may have expired.",
      );
    if (!currentPassword.trim())
      throw new Error("Current password is incorrect");
    account.user.mustChangePassword = false;
    setDemoSessionId(null);
    return { message: "Password changed successfully. Please log in again." };
  },
  async deactivateMyAccount() {
    if (!demoMode)
      return request<{ message: string }>("/users/me", {
        method: "DELETE",
        body: JSON.stringify({ confirm: true }),
      });
    await delay();
    const account = demoAuthAccounts.find(
      ({ user }) => user.id === getDemoSessionId(),
    );
    if (!account)
      throw new Error(
        "Authentication required. Your session may have expired.",
      );
    demoDeactivatedIds.add(account.user.id ?? "");
    account.user.status = "deactivated";
    setDemoSessionId(null);
    return { message: "Account deactivated successfully." };
  },
  async adminSnapshot(): Promise<Snapshot> {
    if (demoMode) {
      await delay();
      const reportCounts = Object.fromEntries(
        ["pending", "under_review", "resolved", "dismissed"].map((s) => [
          s,
          demoReports.filter((r) => r.status === s).length,
        ]),
      );
      return {
        items: demoAccounts,
        pagination: {
          page: 1,
          limit: 10,
          total: demoAccounts.length,
          totalPages: Math.ceil(demoAccounts.length / 10),
        },
        accounts: demoAccounts,
        accountTotal: demoAccounts.length,
        activeAccountTotal: demoAccounts.filter((a) => a.status === "active")
          .length,
        accountPages: Math.ceil(demoAccounts.length / 10),
        providers: demoProviders,
        providerTotal: demoProviders.length,
        activeProviderTotal: demoProviders.filter((p) => p.isActive !== false)
          .length,
        bookings: demoBookings,
        bookingTotal: demoBookings.length,
        reports: demoReports,
        reportTotal: demoReports.length,
        reportCounts,
        openReportTotal: reportCounts.pending + reportCounts.under_review,
        audit: demoAudit,
        auditTotal: demoAudit.length,
        notifications: demoNotifications,
        unreadNotifications: demoNotifications.filter((n) => !n.read).length,
        currentUser: { name: "Mariam El-Sayed", email: "admin@giu.edu.eg" },
      };
    }
    const authResult = await request<{
      user?: { id?: string; name?: string; email?: string; role?: string };
      id?: string;
      name?: string;
      email?: string;
      role?: string;
    }>("/auth/me");
    const me = authResult.user ?? authResult;
    if (me.role !== "admin")
      throw new Error(
        "Administrator access is required. Sign in with an admin account and refresh this page.",
      );
    const [
      a,
      b,
      r,
      l,
      n,
      openPending,
      openReview,
      unread,
      activeAccounts,
      activeProviders,
      resolvedReports,
      dismissedReports,
    ] = await Promise.all([
      request<unknown>("/admin/accounts?page=1&limit=10"),
      request<unknown>("/admin/bookings?page=1&limit=10"),
      request<unknown>("/admin/reports?page=1&limit=10"),
      request<unknown>("/admin/audit-logs?page=1&limit=10"),
      request<unknown>("/notifications?page=1&limit=10"),
      request<unknown>("/admin/reports?page=1&limit=1&status=pending"),
      request<unknown>("/admin/reports?page=1&limit=1&status=under_review"),
      request<unknown>("/notifications?page=1&limit=1&unreadOnly=true"),
      request<unknown>("/admin/accounts?page=1&limit=1&status=active"),
      request<unknown>("/admin/providers?page=1&limit=1&status=active"),
      request<unknown>("/admin/reports?page=1&limit=1&status=resolved"),
      request<unknown>("/admin/reports?page=1&limit=1&status=dismissed"),
    ]);
    const p = await request<unknown>("/admin/providers?page=1&limit=10");
    const accountMeta = paginationOf(a);
    const providerMeta = paginationOf(p);
    const bookingMeta = paginationOf(b);
    const reportMeta = paginationOf(r);
    const auditMeta = paginationOf(l);
    const notices = list<Notice & Record<string, unknown>>(n).map(
      normalizeNotice,
    );
    const accountItems = list<Account>(a).map(normalizeAccount);
    const reportCounts = {
      pending: paginationOf(openPending).total,
      under_review: paginationOf(openReview).total,
      resolved: paginationOf(resolvedReports).total,
      dismissed: paginationOf(dismissedReports).total,
    };
    return {
      items: accountItems,
      pagination: accountMeta,
      accounts: accountItems,
      accountTotal: accountMeta.total,
      activeAccountTotal: paginationOf(activeAccounts).total,
      accountPages: accountMeta.totalPages,
      providers: list<Provider & Record<string, unknown>>(p).map(
        normalizeProvider,
      ),
      providerTotal: providerMeta.total,
      activeProviderTotal: paginationOf(activeProviders).total,
      bookings: list<Booking & Record<string, unknown>>(b).map(
        normalizeBooking,
      ),
      bookingTotal: bookingMeta.total,
      reports: list<Report & Record<string, unknown>>(r).map(normalizeReport),
      reportTotal: reportMeta.total,
      reportCounts,
      openReportTotal: reportCounts.pending + reportCounts.under_review,
      audit: list<AuditEntry & Record<string, unknown>>(l).map(normalizeAudit),
      auditTotal: auditMeta.total,
      notifications: notices,
      unreadNotifications: paginationOf(unread).total,
      currentUser: me,
    };
  },
  async providerAnalytics(params: { from?: string; to?: string; type?: 'airline' | 'hotel' }): Promise<ProviderAnalytics> {
    if (demoMode) {
      await delay();
      return { from: params.from ?? null, to: params.to ?? null, generatedAt: new Date().toISOString(),
        items: demoProviders.filter(provider => !params.type || provider.type === params.type).map(provider => ({ providerId: provider.id ?? provider._id ?? '', name: provider.name, type: provider.type, isActive: provider.isActive !== false, bookingCount: 0, grossRevenueByCurrency: {} })) };
    }
    const qs = new URLSearchParams(Object.entries(params).filter(([, value]) => value).map(([key, value]) => [key, String(value)]));
    return request<ProviderAnalytics>(`/admin/analytics/providers${qs.size ? `?${qs}` : ''}`);
  },
  async listAccounts(params: {
    page: number;
    search?: string;
    role?: string;
    status?: string;
    from?: string;
    to?: string;
  }): Promise<PageResult<Account>> {
    if (demoMode) {
      await delay();
      let items = [...demoAccounts];
      if (params.search)
        items = items.filter((a) =>
          `${a.name} ${a.email}`
            .toLowerCase()
            .includes(params.search!.toLowerCase()),
        );
      if (params.role) items = items.filter((a) => a.role === params.role);
      if (params.status)
        items = items.filter((a) => a.status === params.status);
      if (params.from)
        items = items.filter(
          (a) =>
            !a.createdAt || new Date(a.createdAt) >= new Date(params.from!),
        );
      if (params.to)
        items = items.filter(
          (a) =>
            !a.createdAt ||
            new Date(a.createdAt) <= new Date(`${params.to}T23:59:59`),
        );
      return {
        items: items.slice((params.page - 1) * 10, params.page * 10),
        pagination: {
          page: params.page,
          limit: 10,
          total: items.length,
          totalPages: Math.ceil(items.length / 10),
        },
      };
    }
    const qs = new URLSearchParams({ page: String(params.page), limit: "10" });
    if (params.search) qs.set("search", params.search);
    if (params.role) qs.set("role", params.role);
    if (params.status) qs.set("status", params.status);
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    const data = await request<unknown>(`/admin/accounts?${qs}`);
    return {
      items: list<Account>(data).map(normalizeAccount),
      pagination: paginationOf(data),
    };
  },
  async listProviders(params: {
    page: number;
    search?: string;
    status?: string;
    type?: "airline" | "hotel";
    limit?: number;
  }): Promise<PageResult<Provider>> {
    if (demoMode) {
      await delay();
      let items = [...demoProviders];
      if (params.type) items = items.filter((p) => p.type === params.type);
      if (params.search)
        items = items.filter((p) =>
          p.name.toLowerCase().includes(params.search!.toLowerCase()),
        );
      if (params.status === "active")
        items = items.filter((p) => p.isActive !== false);
      if (params.status === "deactivated")
        items = items.filter((p) => p.isActive === false);
      const limit = params.limit ?? 10;
      return {
        items: items.slice((params.page - 1) * limit, params.page * limit),
        pagination: {
          page: params.page,
          limit,
          total: items.length,
          totalPages: Math.ceil(items.length / limit),
        },
      };
    }
    const qs = new URLSearchParams({
      page: String(params.page),
      limit: String(params.limit ?? 10),
    });
    if (params.type) qs.set("type", params.type);
    if (params.search) qs.set("search", params.search);
    if (params.status) qs.set("status", params.status);
    const data = await request<unknown>(`/admin/providers?${qs}`);
    return {
      items: list<Provider & Record<string, unknown>>(data).map(
        normalizeProvider,
      ),
      pagination: paginationOf(data, params.limit ?? 10),
    };
  },
  async listProviderChoices(type: "airline" | "hotel") {
    // ADM-08: every active provider must be assignable, not only the first page of 100.
    const items: Provider[] = [];
    for (let page = 1; ; page++) {
      const result = await api.listProviders({ page, limit: 100, type, status: "active" });
      items.push(...result.items);
      if (page >= (result.pagination?.totalPages ?? 1) || result.items.length === 0) break;
    }
    return items;
  },
  async listCities(): Promise<ReferenceCity[]> {
    if (demoMode)
      return [
        { cityId: "cairo", name: "Cairo", countryCode: "EG" },
        { cityId: "giza", name: "Giza", countryCode: "EG" },
        { cityId: "alexandria", name: "Alexandria", countryCode: "EG" },
        { cityId: "dubai", name: "Dubai", countryCode: "AE" },
      ];
    return list<ReferenceCity>(
      await request<unknown>("/admin/reference/cities"),
    );
  },
  async listBookings(params: {
    page: number;
    type?: string;
    status?: string;
    from?: string;
    to?: string;
  }): Promise<PageResult<Booking>> {
    if (demoMode) {
      await delay();
      let items = [...demoBookings];
      if (params.type) items = items.filter((b) => b.type === params.type);
      if (params.status)
        items = items.filter((b) => b.status === params.status);
      if (params.from)
        items = items.filter(
          (b) =>
            !b.createdAt || new Date(b.createdAt) >= new Date(params.from!),
        );
      if (params.to)
        items = items.filter(
          (b) =>
            !b.createdAt ||
            new Date(b.createdAt) <= new Date(`${params.to}T23:59:59`),
        );
      return {
        items: items.slice((params.page - 1) * 10, params.page * 10),
        pagination: {
          page: params.page,
          limit: 10,
          total: items.length,
          totalPages: Math.ceil(items.length / 10),
        },
      };
    }
    const qs = new URLSearchParams({ page: String(params.page), limit: "10" });
    if (params.type) qs.set("type", params.type);
    if (params.status) qs.set("status", params.status);
    if (params.from) qs.set("from", params.from);
    if (params.to) qs.set("to", params.to);
    const data = await request<unknown>(`/admin/bookings?${qs}`);
    return {
      items: list<Booking & Record<string, unknown>>(data).map(
        normalizeBooking,
      ),
      pagination: paginationOf(data),
    };
  },
  async listReports(params: {
    page: number;
    status?: string;
  }): Promise<PageResult<Report>> {
    if (demoMode) {
      await delay();
      let items = [...demoReports];
      if (params.status)
        items = items.filter((r) => r.status === params.status);
      return {
        items: items.slice((params.page - 1) * 10, params.page * 10),
        pagination: {
          page: params.page,
          limit: 10,
          total: items.length,
          totalPages: Math.ceil(items.length / 10),
        },
      };
    }
    const qs = new URLSearchParams({ page: String(params.page), limit: "10" });
    if (params.status) qs.set("status", params.status);
    const data = await request<unknown>(`/admin/reports?${qs}`);
    return {
      items: list<Report & Record<string, unknown>>(data).map(normalizeReport),
      pagination: paginationOf(data),
    };
  },
  async listAudit(params: { page: number }): Promise<PageResult<AuditEntry>> {
    if (demoMode) {
      await delay();
      return {
        items: demoAudit.slice((params.page - 1) * 10, params.page * 10),
        pagination: {
          page: params.page,
          limit: 10,
          total: demoAudit.length,
          totalPages: Math.ceil(demoAudit.length / 10),
        },
      };
    }
    const data = await request<unknown>(
      `/admin/audit-logs?page=${params.page}&limit=10`,
    );
    return {
      items: list<AuditEntry & Record<string, unknown>>(data).map(
        normalizeAudit,
      ),
      pagination: paginationOf(data),
    };
  },
  async login(email: string, password: string) {
    return request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },
  async logout() {
    if (demoMode) return;
    await request("/auth/logout", { method: "POST" });
  },
  async setAccountStatus(id: string, status: "active" | "suspended") {
    if (demoMode) {
      const a = demoAccounts.find((x) => (x.id ?? x._id) === id);
      if (a) a.status = status;
      return;
    }
    await request(
      `/admin/accounts/${id}/${status === "active" ? "reactivate" : "suspend"}`,
      { method: "PATCH" },
    );
  },
  async resetPassword(id: string, password: string) {
    if (demoMode) {
      const account = demoAccounts.find((item) => (item.id ?? item._id) === id);
      if (account) account.mustChangePassword = true;
      return;
    }
    await request(`/admin/users/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({ newPassword: password }),
    });
  },
  async setProviderStatus(
    type: "airline" | "hotel",
    id: string,
    active: boolean,
  ) {
    if (demoMode) {
      const p = demoProviders.find((x) => (x.id ?? x._id) === id);
      if (p) p.isActive = active;
      return;
    }
    await request(
      `/admin/providers/${type}/${id}/${active ? "reactivate" : "deactivate"}`,
      { method: "PATCH" },
    );
  },
  async createProvider(
    type: "airline" | "hotel",
    body: Record<string, unknown>,
  ) {
    if (demoMode) {
      demoProviders.unshift({
        id: `demo-${Date.now()}`,
        type,
        name: String(body.name),
        code: body.code as string,
        isActive: true,
        moderatorCount: 0,
      });
      return;
    }
    await request(type === "airline" ? "/airlines" : "/admin/hotels", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  async createModerator(body: Record<string, unknown>) {
    if (demoMode) {
      demoAccounts.unshift({
        id: `demo-${Date.now()}`,
        name: String(body.name),
        email: String(body.email),
        role: String(body.role),
        status: "active",
        mustChangePassword: true,
        createdAt: new Date().toISOString(),
      });
      return;
    }
    await request("/admin/moderators", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  async resolveReport(
    id: string,
    action: "dismiss" | "hide" | "delete" | "resolve",
  ) {
    if (demoMode) {
      demoReports = demoReports.map((r) =>
        (r.id ?? r._id) === id
          ? { ...r, status: action === "dismiss" ? "dismissed" : "resolved" }
          : r,
      );
      demoAudit.unshift({
        id: `a-${Date.now()}`,
        action:
          action === "dismiss"
            ? "REPORT_DISMISSED"
            : action === "resolve"
              ? "REPORT_RESOLVED"
              : action === "hide"
                ? "CONTENT_HIDDEN"
                : "CONTENT_DELETED",
        actorName: "Platform Admin",
        targetType: "Report",
        targetId: id,
        createdAt: new Date().toISOString(),
      });
      return;
    }
    await request(`/admin/reports/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: action === "dismiss" ? "dismissed" : "resolved",
        ...(action === "resolve" ? {} : { action }),
      }),
    });
  },
  async setReportStatus(id: string, status: "under_review") {
    if (demoMode) {
      demoReports = demoReports.map((r) =>
        (r.id ?? r._id) === id ? { ...r, status } : r,
      );
      return;
    }
    await request(`/admin/reports/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },
  async moderateContent(
    type: "post" | "comment",
    id: string,
    action: "hide" | "delete",
  ) {
    if (demoMode) {
      demoAudit.unshift({
        id: `a-${Date.now()}`,
        action: action === "hide" ? "CONTENT_HIDDEN" : "CONTENT_DELETED",
        actorName: "Platform Admin",
        targetType: type,
        targetId: id,
        createdAt: new Date().toISOString(),
      });
      return;
    }
    if (action === "hide")
      await request(`/admin/content/${type}/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ isHidden: true }),
      });
    else await request(`/admin/content/${type}/${id}`, { method: "DELETE" });
  },
  async markNotificationRead(id: string) {
    if (demoMode) {
      const n = demoNotifications.find((x) => (x.id ?? x._id) === id);
      if (n) n.read = true;
      return;
    }
    await request(`/notifications/${id}/read`, { method: "PATCH" });
  },
  async markAllNotificationsRead() {
    if (demoMode) {
      demoNotifications.forEach((n) => (n.read = true));
      return;
    }
    await request("/notifications/read-all", { method: "PATCH" });
  },
  getDemoProviders(type: "airline" | "hotel") {
    return demoProviders.filter((p) => p.type === type);
  },
};
