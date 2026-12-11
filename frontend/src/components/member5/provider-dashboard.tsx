"use client";

import Link from "next/link";
import Image from "next/image";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type CurrentUser } from "@/lib/api";
import { isAuthenticationError, loginHref, roleHomePath } from "@/lib/auth";
import {
  providerDashboardApi as providerApi,
  type Airport,
  type CalendarSlot,
  type Flight,
  type HotelLocationOption,
  type HotelReservation,
  type HotelReview,
  type HotelRoom,
  type ProviderAirline,
  type ProviderHotel,
} from "@/lib/provider-dashboard";
import { PLATFORM_CURRENCY } from '@/lib/currency';
import "./provider-dashboard.css";

type Role = "airline_moderator" | "hotel_moderator";
type Tab = "overview" | "profile" | "inventory" | "policies" | "bookings" | "reviews";
type PolicyTier = {
  hoursBeforeDeparture?: string;
  hoursBeforeCheckIn?: string;
  refundPercentage: string;
};
const idOf = (
  value: string | { id?: string; _id?: string } | null | undefined,
) => (typeof value === "string" ? value : (value?.id ?? value?._id ?? ""));
const errorText = (value: unknown) =>
  value instanceof Error
    ? value.message
    : "Something went wrong. Please try again.";
const money = (amount: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: PLATFORM_CURRENCY,
    maximumFractionDigits: 2,
  }).format(amount);
const dateText = (value: string) =>
  value
    ? new Date(value).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";
const DASHBOARD_PAGE_SIZE = 10;
function useListPagination<T>(items: T[]) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / DASHBOARD_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  return { items: items.slice((currentPage - 1) * DASHBOARD_PAGE_SIZE, currentPage * DASHBOARD_PAGE_SIZE), page: currentPage, totalPages, setPage };
}
function PaginationControls({ page, totalPages, onPage }: { page: number; totalPages: number; onPage: (page: number) => void }) {
  if (totalPages <= 1) return null;
  return <nav className="p5-pagination" aria-label="Table pages"><button type="button" className="p5-button p5-button-light" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button type="button" className="p5-button p5-button-light" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button></nav>;
}
const navigation: { id: Tab; label: string; icon: string }[] = [
  { id: "overview", label: "Overview", icon: "◫" },
  { id: "profile", label: "Profile", icon: "⌂" },
  { id: "inventory", label: "Inventory", icon: "▦" },
  { id: "policies", label: "Policies", icon: "▤" },
  { id: "bookings", label: "Bookings", icon: "▣" },
  { id: "reviews", label: "Reviews", icon: "☆" },
];

export function ProviderDashboard({ role }: { role: Role }) {
  const router = useRouter();
  const airline = role === "airline_moderator";
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [providerId, setProviderId] = useState("");
  const [profile, setProfile] = useState<
    ProviderAirline | ProviderHotel | null
  >(null);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [airports, setAirports] = useState<Airport[]>([]);
  const [rooms, setRooms] = useState<HotelRoom[]>([]);
  const [reservations, setReservations] = useState<HotelReservation[]>([]);
  const [hotelReviews, setHotelReviews] = useState<HotelReview[]>([]);
  const [hotelReviewPages, setHotelReviewPages] = useState(0);
  const [hotelReviewPage, setHotelReviewPage] = useState(1);
  const [reviewReplies, setReviewReplies] = useState<Record<string, string>>({});
  const [replyBusy, setReplyBusy] = useState<string | null>(null);
  const [calendar, setCalendar] = useState<CalendarSlot[]>([]);
  const [cityOptions, setCityOptions] = useState<HotelLocationOption[]>([]);
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [flightBookings, setFlightBookings] = useState<
    Record<string, Record<string, unknown>[]>
  >({});
  const [profileForm, setProfileForm] = useState<Record<string, string>>({});
  const [baggageForm, setBaggageForm] = useState<Record<string, string>>({});
  const [airlineRules, setAirlineRules] = useState<PolicyTier[]>([
    { hoursBeforeDeparture: "48", refundPercentage: "80" },
    { hoursBeforeDeparture: "24", refundPercentage: "50" },
  ]);
  const [afterDeparture, setAfterDeparture] = useState("0");
  const [hotelRules, setHotelRules] = useState<PolicyTier[]>([
    { hoursBeforeCheckIn: "48", refundPercentage: "100" },
    { hoursBeforeCheckIn: "24", refundPercentage: "50" },
  ]);
  const [flightForm, setFlightForm] = useState({
    flightNumber: "",
    originAirportId: "",
    destinationAirportId: "",
    departureLocal: "",
    arrivalLocal: "",
  });
  const [cabinForm, setCabinForm] = useState({
    class: "economy",
    capacity: "120",
    price: "150",
    freeBaggageCount: "1",
    maxWeightKgPerBag: "23",
  });
  const [roomForm, setRoomForm] = useState({
    roomName: "",
    roomType: "",
    beds: "1",
    capacity: "2",
    pricePerNight: "120",
    amenities: "",
  });
  const [calendarRange, setCalendarRange] = useState({
    start: "2027-01-18",
    end: "2027-01-24",
  });
  const [availabilityForm, setAvailabilityForm] = useState({
    roomId: "",
    date: "",
    endDate: "",
    isBlocked: true,
  });
  const [policyForm, setPolicyForm] = useState({
    cancellationPolicy: "",
    smokingAllowed: false,
    petsAllowed: false,
    otherRules: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const current = await api.currentUser();
      if (current.role !== role) {
        router.replace(roleHomePath(current.role));
        return;
      }
      setUser(current);
      const assigned = airline
        ? current.assignedAirline
        : current.assignedHotel;
      if (!assigned) {
        setProfile(null);
        setError(
          "No provider is assigned to this moderator account. Ask an administrator to assign a provider.",
        );
        return;
      }
      setProviderId(assigned);
      if (airline) {
        const [data, airportList, flightList] = await Promise.all([
          providerApi.airline(assigned),
          providerApi.airports(),
          providerApi.flights(assigned),
        ]);
        setProfile(data);
        setAirports(airportList);
        setFlights(flightList);
        setProfileForm({ name: data.name, code: data.code });
        const baggage = (data.baggagePolicy ?? {}) as Record<string, unknown>;
        setBaggageForm({
          carryOnAllowanceKg: String(baggage.carryOnAllowanceKg ?? 8),
          checkedBaggageAllowanceKg: String(
            baggage.checkedBaggageAllowanceKg ?? 23,
          ),
          extraBaggagePricePerKg: String(baggage.extraBaggagePricePerKg ?? 4),
          extraBagPrice: String(baggage.extraBagPrice ?? 30),
          maxExtraBagsPerPassenger: String(
            baggage.maxExtraBagsPerPassenger ?? 2,
          ),
        });
        const cp = (data.cancellationPolicy ?? {}) as {
          rules?: { hoursBeforeDeparture: number; refundPercentage: number }[];
          refundPercentageAfterDeparture?: number;
        };
        if (cp.rules?.length)
          setAirlineRules(
            cp.rules.map((r) => ({
              hoursBeforeDeparture: String(r.hoursBeforeDeparture),
              refundPercentage: String(r.refundPercentage),
            })),
          );
        if (cp.refundPercentageAfterDeparture !== undefined)
          setAfterDeparture(String(cp.refundPercentageAfterDeparture));
      } else {
        const [data, roomList, reservationList, locations] = await Promise.all([
          providerApi.hotel(assigned),
          providerApi.rooms(assigned),
          providerApi.reservations(assigned),
          providerApi.hotelLocations(assigned),
        ]);
        setProfile(data);
        setRooms(roomList);
        setReservations(reservationList);
        setCityOptions(locations);
        setProfileForm({
          name: data.name,
          address: data.address,
          cityId: data.cityId,
          description: data.description,
          starRating: String(data.starRating),
          checkInTime: data.checkInTime,
          checkOutTime: data.checkOutTime,
          amenities: data.amenities.join(", "),
        });
        const policy = data.policies ?? {};
        const rules = policy.cancellationRules as
          | { hoursBeforeCheckIn: number; refundPercentage: number }[]
          | undefined;
        if (rules?.length)
          setHotelRules(
            rules.map((r) => ({
              hoursBeforeCheckIn: String(r.hoursBeforeCheckIn),
              refundPercentage: String(r.refundPercentage),
            })),
          );
        setPolicyForm({
          cancellationPolicy: String(policy.cancellationPolicy ?? ""),
          smokingAllowed: Boolean(policy.smokingAllowed),
          petsAllowed: Boolean(policy.petsAllowed),
          otherRules: Array.isArray(policy.otherRules)
            ? policy.otherRules.join("\n")
            : "",
        });
        setAvailabilityForm((prev) => ({ ...prev, roomId: idOf(roomList[0]) }));
      }
    } catch (reason) {
      if (isAuthenticationError(reason))
        router.replace(loginHref(airline ? "/airline" : "/hotel"));
      else setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }, [airline, role, router]);
  useEffect(() => {
    void load();
  }, [load]);
  async function loadHotelReviews(page = 1) {
    if (airline || !providerId) return;
    setError("");
    try {
      const result = await providerApi.hotelReviews(providerId, page);
      setHotelReviews(result.data);
      setHotelReviewPages(result.pagination.pages);
      setHotelReviewPage(page);
    } catch (reason) { setError(errorText(reason)); }
  }
  async function submitHotelReply(review: HotelReview) {
    const reviewId = idOf(review);
    const text = (reviewReplies[reviewId] ?? "").trim();
    if (!text || text.length > 2000) { setError("Write a reply between 1 and 2,000 characters."); return; }
    setReplyBusy(reviewId); setError(""); setNotice("");
    try {
      const result = await providerApi.replyToHotelReview(reviewId, text);
      setHotelReviews(current => current.map(item => idOf(item) === reviewId ? { ...item, moderatorReply: result.moderatorReply } : item));
      // Drop the draft so the textarea shows the saved reply.
      setReviewReplies(current => { const next = { ...current }; delete next[reviewId]; return next; });
      setNotice("Your reply has been posted.");
    } catch (reason) { setError(errorText(reason)); }
    finally { setReplyBusy(null); }
  }
  const title = airline
    ? ((profile as ProviderAirline | null)?.name ?? "Airline workspace")
    : ((profile as ProviderHotel | null)?.name ?? "Hotel workspace");
  const locationById = useMemo(
    () => Object.fromEntries(airports.map((a) => [idOf(a), a])),
    [airports],
  );
  const visibleFlights = useMemo(
    () =>
      [...flights].sort(
        (a, b) => Date.parse(a.departureTime) - Date.parse(b.departureTime),
      ),
    [flights],
  );

  async function run(
    action: () => Promise<unknown>,
    message: string,
    reload = false,
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(message);
      if (reload) await load();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (airline)
      await run(async () => {
        const updated = await providerApi.updateAirline(providerId, {
          name: profileForm.name.trim(),
          code: profileForm.code.trim().toUpperCase(),
        });
        setProfile(updated);
      }, "Airline profile saved.");
    else
      await run(async () => {
        const updated = await providerApi.updateHotel(providerId, {
          name: profileForm.name.trim(),
          address: profileForm.address.trim(),
          cityId: profileForm.cityId.trim(),
          description: profileForm.description.trim(),
          starRating: Number(profileForm.starRating),
          checkInTime: profileForm.checkInTime,
          checkOutTime: profileForm.checkOutTime,
          amenities: profileForm.amenities
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        });
        setProfile(updated);
      }, "Hotel profile saved.");
  }
  async function savePolicies(event: React.FormEvent) {
    event.preventDefault();
    const tiers = airline ? airlineRules : hotelRules;
    const thresholds = tiers.map((rule) =>
      Number(airline ? rule.hoursBeforeDeparture : rule.hoursBeforeCheckIn),
    );
    if (new Set(thresholds).size !== thresholds.length) {
      setError("Each cancellation tier needs a unique day threshold.");
      return;
    }
    if (airline)
      await run(async () => {
        await providerApi.baggage(providerId, {
          ...Object.fromEntries(
            Object.entries(baggageForm).map(([k, v]) => [k, Number(v)]),
          ),
          currency: PLATFORM_CURRENCY,
        });
        await providerApi.airlinePolicy(providerId, {
          rules: airlineRules.map((r) => ({
            hoursBeforeDeparture: Number(r.hoursBeforeDeparture),
            refundPercentage: Number(r.refundPercentage),
          })),
          refundPercentageAfterDeparture: Number(afterDeparture),
        });
      }, "Baggage and cancellation policies saved.");
    else
      await run(async () => {
        const value = {
          cancellationPolicy: policyForm.cancellationPolicy.trim(),
          cancellationRules: hotelRules.map((r) => ({
            hoursBeforeCheckIn: Number(r.hoursBeforeCheckIn),
            refundPercentage: Number(r.refundPercentage),
          })),
          smokingAllowed: policyForm.smokingAllowed,
          petsAllowed: policyForm.petsAllowed,
          otherRules: policyForm.otherRules
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
        };
        const updated = await providerApi.hotelPolicy(providerId, value);
        if (profile)
          setProfile({
            ...profile,
            policies: updated as Record<string, unknown>,
          });
      }, "Hotel policies saved.");
  }
  async function saveFlight(event: React.FormEvent) {
    event.preventDefault();
    const origin = locationById[flightForm.originAirportId];
    const destination = locationById[flightForm.destinationAirportId];
    if (!origin || !destination) {
      setError("Choose both airports from the reference list.");
      return;
    }
    if (origin.id === destination.id) {
      setError("Departure and arrival airports must be different.");
      return;
    }
    let departureTime: string;
    let arrivalTime: string;
    try {
      departureTime = toZonedIso(flightForm.departureLocal, origin.timeZone);
      arrivalTime = toZonedIso(flightForm.arrivalLocal, destination.timeZone);
    } catch {
      setError("Enter valid local departure and arrival dates and times.");
      return;
    }
    if (Date.parse(departureTime) <= Date.now()) {
      setError("Departure must be in the future.");
      return;
    }
    if (Date.parse(arrivalTime) <= Date.parse(departureTime)) {
      setError("Arrival must be after departure.");
      return;
    }
    await run(async () => {
      await providerApi.createFlight({
        flightNumber: flightForm.flightNumber.trim().toUpperCase(),
        airlineId: providerId,
        originAirportId: origin.id,
        destinationAirportId: destination.id,
        departureTime,
        arrivalTime,
        cabins: [
          {
            class: cabinForm.class,
            capacity: Number(cabinForm.capacity),
            price: Number(cabinForm.price),
            freeBaggageCount: Number(cabinForm.freeBaggageCount),
            maxWeightKgPerBag: Number(cabinForm.maxWeightKgPerBag),
            currency: PLATFORM_CURRENCY,
          },
        ],
      });
      await load();
    }, "Flight scheduled. Cabin inventory is ready.");
  }
  async function saveRoom(event: React.FormEvent) {
    event.preventDefault();
    if (!roomForm.roomName.trim() || !roomForm.roomType.trim()) {
      setError("Room name and type are required.");
      return;
    }
    await run(async () => {
      await providerApi.createRoom(providerId, {
        roomName: roomForm.roomName.trim(),
        roomType: roomForm.roomType.trim(),
        beds: Number(roomForm.beds),
        capacity: Number(roomForm.capacity),
        pricePerNight: Number(roomForm.pricePerNight),
        amenities: roomForm.amenities
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean),
      });
      setRoomForm({
        roomName: "",
        roomType: "",
        beds: "1",
        capacity: "2",
        pricePerNight: "120",
        amenities: "",
      });
      await load();
    }, "Room added to inventory.");
  }
  async function loadCalendar() {
    await run(async () => {
      setCalendar(
        await providerApi.calendar(
          providerId,
          calendarRange.start,
          calendarRange.end,
        ),
      );
    }, "Room calendar refreshed.");
  }
  async function applyAvailability(event: React.FormEvent) {
    event.preventDefault();
    if (!availabilityForm.roomId || !availabilityForm.date) {
      setError("Choose a room and start date.");
      return;
    }
    if (
      availabilityForm.endDate &&
      availabilityForm.endDate < availabilityForm.date
    ) {
      setError("End date must be on or after the start date.");
      return;
    }
    await run(
      async () => {
        await providerApi.availability(providerId, availabilityForm.roomId, {
          date: availabilityForm.date,
          ...(availabilityForm.endDate
            ? { endDate: availabilityForm.endDate }
            : {}),
          isAvailable: !availabilityForm.isBlocked,
          isBlocked: availabilityForm.isBlocked,
        });
        setCalendar(
          await providerApi.calendar(
            providerId,
            calendarRange.start,
            calendarRange.end,
          ),
        );
      },
      availabilityForm.isBlocked
        ? "Selected dates blocked."
        : "Selected dates opened for booking.",
    );
  }
  async function uploadImage(file: File | undefined, kind: "logo" | "hotel") {
    if (!file) return;
    setUploadBusy(true);
    try {
      await run(
        async () => {
          const result =
            kind === "logo"
              ? await providerApi.uploadLogo(providerId, file)
              : await providerApi.uploadHotelImage(providerId, file);
          setProfile(result);
        },
        kind === "logo" ? "Logo uploaded." : "Hotel photo uploaded.",
      );
    } finally {
      setUploadBusy(false);
    }
  }
  function downloadCsv(content: string, name: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([content], { type: "text/csv;charset=utf-8" }),
    );
    link.download = name;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  async function exportCsv(flightId: string) {
    await run(
      async () =>
        downloadCsv(
          await providerApi.exportPassengers(flightId),
          `passengers-${flightId}.csv`,
        ),
      "Passenger CSV downloaded.",
    );
  }

  if (loading)
    return (
      <main className="provider5-loading">
        <span className="provider5-spinner" />
        Loading your provider workspace…
      </main>
    );
  if (!user || (error && !profile))
    return (
      <main className="provider5-screen">
        <header className="provider5-header">
          <Link href="/" className="provider5-brand">
            <span>✦</span> GIU Travel
          </Link>
          <Link href="/account">Account settings</Link>
        </header>
        <section className="provider5-access">
          <div className="provider5-access-icon">{airline ? "✈" : "⌂"}</div>
          <div className="provider5-eyebrow">
            {airline ? "AIRLINE MODERATOR" : "HOTEL MODERATOR"}
          </div>
          <h1>{error ? "Workspace unavailable" : "Your provider workspace"}</h1>
          <p>{error || "Your assigned provider workspace is loading."}</p>
          {error && (
            <button
              className="p5-button p5-button-light"
              onClick={() => void load()}
            >
              Try again
            </button>
          )}
          <Link href="/account" className="p5-link">
            Account settings →
          </Link>
        </section>
      </main>
    );

  return (
    <main className="provider5-screen">
      <header className="provider5-header">
        <Link
          href={airline ? "/airline" : "/hotel"}
          className="provider5-brand"
        >
          <span>✦</span> GIU Travel <small>PROVIDER DESK</small>
        </Link>
        <div className="provider5-header-actions">
          <span className="provider5-secure">
            ◉ &nbsp;{airline ? "Airline moderator" : "Hotel moderator"}
          </span>
          <Link href="/account">Account</Link>
          <button
            onClick={() =>
              void run(async () => {
                await api.logoutAccount();
                router.replace("/login");
              }, "Signed out.")
            }
          >
            Sign out
          </button>
        </div>
      </header>
      <div className="provider5-layout">
        <aside className="provider5-sidebar">
          <div className="provider5-provider-card">
            <div className="provider5-provider-avatar">
              {airline ? "✈" : "⌂"}
            </div>
            <div>
              <small>YOUR {airline ? "AIRLINE" : "HOTEL"}</small>
              <strong>{title}</strong>
              <span>Assigned workspace</span>
            </div>
          </div>
          <nav aria-label="Provider workspace">
            {navigation.filter((item) => item.id !== "reviews" || !airline).map((item) => (
              <button
                key={item.id}
                className={activeTab === item.id ? "active" : ""}
                onClick={() => { setActiveTab(item.id); if (item.id === "reviews") void loadHotelReviews(1); }}
              >
                <span>{item.icon}</span>
                {item.label}
                {item.id === "bookings" && (
                  <b>{airline ? flights.length : reservations.length}</b>
                )}
              </button>
            ))}
          </nav>
          <div className="provider5-sidebar-foot">
            <span className="provider5-live-dot" /> API access is protected
            <br />
            by your moderator role
          </div>
        </aside>
        <section className="provider5-content">
          <div className="provider5-page-head">
            <div>
              <div className="provider5-eyebrow">
                {airline ? "AIRLINE CONTROL CENTER" : "HOTEL CONTROL CENTER"}
              </div>
              <h1>
                {activeTab === "overview"
                  ? `Welcome back, ${user.name.split(" ")[0]}`
                  : navigation.find((n) => n.id === activeTab)?.label}
              </h1>
              <p>
                {activeTab === "overview"
                  ? `Here’s the latest for ${title}. Your changes apply to this assigned provider.`
                  : `${title} · All changes are verified by the platform service.`}
              </p>
            </div>
            <div className="provider5-date">
              <small>WORKSPACE</small>
              <strong>
                {new Intl.DateTimeFormat(undefined, {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                }).format(new Date())}
              </strong>
            </div>
          </div>
          {error && (
            <div className="p5-alert p5-alert-error" role="alert">
              <span>!</span>
              <div>{error}</div>
              <button onClick={() => setError("")}>×</button>
            </div>
          )}
          {notice && (
            <div className="p5-alert p5-alert-success" role="status">
              <span>✓</span>
              <div>{notice}</div>
              <button onClick={() => setNotice("")}>×</button>
            </div>
          )}
          {activeTab === "overview" && (
            <Overview
              airline={airline}
              flights={flights}
              rooms={rooms}
              reservations={reservations}
              profile={profile}
              onOpen={setActiveTab}
              onRefresh={() => void load()}
              busy={busy}
            />
          )}
          {activeTab === "profile" && (
            <form className="p5-card p5-form" onSubmit={saveProfile}>
              <CardHeading
                icon="◈"
                title={`${airline ? "Airline" : "Hotel"} profile`}
                text="Keep the public provider details accurate and current."
              />
              <div className="p5-form-grid">
                <Field label="Display name" required>
                  <input
                    required
                    maxLength={100}
                    value={profileForm.name ?? title}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, name: e.target.value })
                    }
                  />
                </Field>
                {airline ? (
                  <Field label="Airline code" hint="2–3 letters or numbers">
                    <input
                      required
                      maxLength={3}
                      value={
                        profileForm.code ?? (profile as ProviderAirline).code
                      }
                      onChange={(e) =>
                        setProfileForm({
                          ...profileForm,
                          code: e.target.value.toUpperCase(),
                        })
                      }
                    />
                  </Field>
                ) : (
                  <>
                    <Field label="City & country">
                      <select
                        required
                        value={
                          profileForm.cityId ??
                          (profile as ProviderHotel).cityId
                        }
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            cityId: e.target.value,
                          })
                        }
                      >
                        {cityOptions.map((city) => (
                          <option key={city.cityId} value={city.cityId}>
                            {city.name}, {city.countryName}
                          </option>
                        ))}
                      </select>
                      <small>Choose a seeded city and country.</small>
                    </Field>
                    <Field label="Address">
                      <input
                        required
                        value={
                          profileForm.address ??
                          (profile as ProviderHotel).address
                        }
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            address: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label="Star class">
                      <select
                        value={
                          profileForm.starRating ??
                          String((profile as ProviderHotel).starRating)
                        }
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            starRating: e.target.value,
                          })
                        }
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n} star{n === 1 ? "" : "s"}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Check-in time">
                      <input
                        type="time"
                        required
                        value={
                          profileForm.checkInTime ??
                          (profile as ProviderHotel).checkInTime
                        }
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            checkInTime: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label="Check-out time">
                      <input
                        type="time"
                        required
                        value={
                          profileForm.checkOutTime ??
                          (profile as ProviderHotel).checkOutTime
                        }
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            checkOutTime: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field
                      label="Amenities"
                      hint="Separate each amenity with a comma"
                    >
                      <input
                        value={
                          profileForm.amenities ??
                          (profile as ProviderHotel).amenities.join(", ")
                        }
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            amenities: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label="Description" wide>
                      <textarea
                        required
                        rows={4}
                        value={
                          profileForm.description ??
                          (profile as ProviderHotel).description
                        }
                        onChange={(e) =>
                          setProfileForm({
                            ...profileForm,
                            description: e.target.value,
                          })
                        }
                      />
                    </Field>
                  </>
                )}
              </div>
              {airline ? (
                <>
                <MediaUpload
                  label="Airline logo"
                  helper="JPG or PNG · up to 5 MB · one logo"
                  image={(profile as ProviderAirline).logo}
                  busy={uploadBusy}
                  onFile={(file) => void uploadImage(file, "logo")}
                />
                {(profile as ProviderAirline).logo && <button type="button" disabled={busy || uploadBusy}
                  onClick={() => void run(async () => setProfile(await providerApi.removeLogo(providerId)), "Logo removed.")}>
                  Remove logo
                </button>}
                </>
              ) : (
                <HotelPhotos
                  hotel={profile as ProviderHotel}
                  busy={uploadBusy || busy}
                  onFile={(file) => void uploadImage(file, "hotel")}
                  onRemove={(id) =>
                    void run(
                      async () =>
                        setProfile(
                          await providerApi.removeHotelImage(providerId, id),
                        ),
                      "Hotel photo removed.",
                    )
                  }
                />
              )}
              <div className="p5-form-actions">
                <small>
                  Changes are saved to your assigned provider profile.
                </small>
                <button className="p5-button p5-button-primary" disabled={busy}>
                  {busy ? "Saving…" : "Save profile"} <span>→</span>
                </button>
              </div>
            </form>
          )}
          {activeTab === "inventory" &&
            (airline ? (
              <AirlineInventory
                flights={visibleFlights}
                airports={locationById}
                form={flightForm}
                setForm={setFlightForm}
                cabin={cabinForm}
                setCabin={setCabinForm}
                airportList={airports}
                busy={busy}
                onCreate={saveFlight}
                onCancel={(flight) => {
                  if (
                    window.confirm(
                      `Cancel ${flight.flightNumber}? Confirmed passengers will be eligible for a 100% refund.`,
                    )
                  )
                    void run(
                      () => providerApi.cancelFlight(idOf(flight)),
                      "Flight cancelled. Passengers are eligible for a full refund.",
                      true,
                    );
                }}
                onExport={exportCsv}
                onSchedule={(flight, times) =>
                  void run(
                    () =>
                      providerApi.updateFlight(idOf(flight), {
                        departureTime: toZonedIso(
                          times.departure,
                          locationById[idOf(flight.originAirportId)]
                            ?.timeZone ?? "UTC",
                        ),
                        arrivalTime: toZonedIso(
                          times.arrival,
                          locationById[idOf(flight.destinationAirportId)]
                            ?.timeZone ?? "UTC",
                        ),
                      }),
                    "Schedule updated. Passengers have been notified.",
                    true,
                  )
                }
                onCabin={async (flight, cabin) => {
                  const existing = flight.cabins.find(
                    (c) => c.class === cabin.class,
                  );
                  await run(
                    async () => {
                      if (existing?._id)
                        await providerApi.updateCabin(
                          idOf(flight),
                          existing._id,
                          cabin,
                        );
                      else await providerApi.addCabin(idOf(flight), cabin);
                      await load();
                    },
                    existing ? "Cabin updated." : "Cabin added.",
                  );
                }}
              />
            ) : (
              <HotelInventory
                rooms={rooms}
                busy={busy}
                form={roomForm}
                setForm={setRoomForm}
                onCreate={saveRoom}
                onUpdate={(room, body) =>
                  void run(
                    () => providerApi.updateRoom(providerId, idOf(room), body),
                    "Room details updated.",
                    true,
                  )
                }
                onDeactivate={(room) => {
                  if (window.confirm(`Deactivate room ${room.roomName}? It will leave search results.`)) {
                    void run(
                      () => providerApi.updateRoom(providerId, idOf(room), { isActive: false }),
                      "Room deactivated.",
                      true,
                    );
                  }
                }}
                onDelete={(room) => {
                  if (
                    window.confirm(
                      `Permanently delete room ${room.roomName}? Only rooms with no reservation history can be deleted.`,
                    )
                  )
                    void run(
                      () => providerApi.deleteRoom(providerId, idOf(room)),
                      "Room deleted.",
                      true,
                    );
                }}
                range={calendarRange}
                setRange={setCalendarRange}
                calendar={calendar}
                onCalendar={loadCalendar}
                availability={availabilityForm}
                setAvailability={setAvailabilityForm}
                onAvailability={applyAvailability}
              />
            ))}
          {activeTab === "policies" && (
            <form className="p5-card p5-form" onSubmit={savePolicies}>
              <CardHeading
                icon="▤"
                title={
                  airline ? "Baggage & cancellation policies" : "Stay policies"
                }
                text={
                  airline
                    ? "Set baggage allowances and refund tiers for this airline."
                    : "Tell guests what to expect and when cancellation refunds apply."
                }
              />
              {airline ? (
                <>
                  <h3 className="p5-section-label">Baggage allowance</h3>
                  <div className="p5-form-grid p5-form-grid-3">
                    {[
                      ["carryOnAllowanceKg", "Carry-on allowance", "kg"],
                      [
                        "checkedBaggageAllowanceKg",
                        "Free checked baggage",
                        "kg",
                      ],
                      [
                        "extraBaggagePricePerKg",
                        "Extra weight price",
                        `${PLATFORM_CURRENCY} / kg`,
                      ],
                      ["extraBagPrice", "Extra bag price", `${PLATFORM_CURRENCY} / bag`],
                      [
                        "maxExtraBagsPerPassenger",
                        "Maximum extra bags",
                        "bags",
                      ],
                    ].map(([key, label, unit]) => (
                      <Field key={key} label={label} hint={unit}>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          required
                          value={baggageForm[key]}
                          onChange={(e) =>
                            setBaggageForm({
                              ...baggageForm,
                              [key]: e.target.value,
                            })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                  <PolicyTiers
                    label="Refund tiers · hours before departure"
                    rules={airlineRules}
                    setRules={setAirlineRules}
                    thresholdKey="hoursBeforeDeparture"
                  />
                  <Field label="Refund after departure" hint="Percent">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={afterDeparture}
                      onChange={(e) => setAfterDeparture(e.target.value)}
                    />
                  </Field>
                </>
              ) : (
                <>
                  <Field
                    label="Cancellation policy"
                    hint="Shown to travelers when they review a reservation"
                  >
                    <textarea
                      rows={3}
                      value={policyForm.cancellationPolicy}
                      onChange={(e) =>
                        setPolicyForm({
                          ...policyForm,
                          cancellationPolicy: e.target.value,
                        })
                      }
                    />
                  </Field>
                  <PolicyTiers
                    label="Refund tiers · hours before check-in"
                    rules={hotelRules}
                    setRules={setHotelRules}
                    thresholdKey="hoursBeforeCheckIn"
                  />
                  <div className="p5-toggle-row">
                    <label>
                      <input
                        type="checkbox"
                        checked={policyForm.smokingAllowed}
                        onChange={(e) =>
                          setPolicyForm({
                            ...policyForm,
                            smokingAllowed: e.target.checked,
                          })
                        }
                      />{" "}
                      Smoking allowed
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={policyForm.petsAllowed}
                        onChange={(e) =>
                          setPolicyForm({
                            ...policyForm,
                            petsAllowed: e.target.checked,
                          })
                        }
                      />{" "}
                      Pets allowed
                    </label>
                  </div>
                  <Field label="Other rules" hint="One rule per line">
                    <textarea
                      rows={4}
                      value={policyForm.otherRules}
                      onChange={(e) =>
                        setPolicyForm({
                          ...policyForm,
                          otherRules: e.target.value,
                        })
                      }
                    />
                  </Field>
                </>
              )}
              <div className="p5-form-actions">
                <small>Values are submitted in {PLATFORM_CURRENCY} where applicable.</small>
                <button className="p5-button p5-button-primary" disabled={busy}>
                  {busy ? "Saving…" : "Save policies"} <span>→</span>
                </button>
              </div>
            </form>
          )}
          {activeTab === "bookings" &&
            (airline ? (
              <AirlineBookings
                flights={visibleFlights}
                bookings={flightBookings}
                onOpen={async (flight) => {
                  try {
                    setFlightBookings({
                      ...flightBookings,
                      [idOf(flight)]: await providerApi.passengerBookings(
                        idOf(flight),
                      ),
                    });
                  } catch (reason) {
                    setError(errorText(reason));
                  }
                }}
                onExport={exportCsv}
              />
            ) : (
              <HotelReservations reservations={reservations} />
            ))}
          {activeTab === "reviews" && !airline && <section className="p5-review-panel" aria-label="Guest reviews">
            <div className="p5-review-heading"><div><h2>Guest reviews</h2><p>Respond to feedback for your assigned hotel.</p></div><button type="button" className="p5-button p5-button-light" disabled={busy} onClick={() => void loadHotelReviews(hotelReviewPage)}>Refresh</button></div>
            {error && <p className="p5-review-error" role="alert">{error}</p>}
            {!hotelReviews.length ? <p className="p5-review-empty">No guest reviews to show on this page.</p> : <div className="p5-review-list">{hotelReviews.map(review => {
              const reviewId = idOf(review);
              return <article className="p5-review-card" key={reviewId}>
                <header><div><b>{review.authorName ?? review.author?.name ?? "Traveler"}</b><span>{dateText(review.createdAt)}</span></div><strong aria-label={`${review.rating} out of 5 stars`}>{"★".repeat(Math.max(0, Math.min(5, review.rating)))}</strong></header>
                <p>{review.comment}</p>
                <form onSubmit={event => { event.preventDefault(); void submitHotelReply(review); }}>
                  <label htmlFor={`reply-${reviewId}`}>Your hotel reply</label>
                  <textarea id={`reply-${reviewId}`} rows={3} maxLength={2000} value={reviewReplies[reviewId] ?? review.moderatorReply?.text ?? ""} onChange={event => setReviewReplies(current => ({ ...current, [reviewId]: event.target.value }))} placeholder="Thank the traveler or address their feedback…" />
                  <div><small>Up to 2,000 characters</small><button type="submit" className="p5-button p5-button-primary" disabled={replyBusy === reviewId}>{replyBusy === reviewId ? "Posting…" : review.moderatorReply ? "Update reply" : "Post reply"}</button></div>
                </form>
              </article>;
            })}</div>}
            {hotelReviewPages > 1 && <PaginationControls page={hotelReviewPage} totalPages={hotelReviewPages} onPage={page => void loadHotelReviews(page)} />}
          </section>}
        </section>
      </div>
      <footer className="provider5-footer">
        <span>GIU Travel · Provider workspace</span>
        <span>Secure access · {user.email}</span>
      </footer>
    </main>
  );
}

function toZonedIso(value: string, zone: string) {
  if (!value) throw new Error("missing time");
  const [date, time] = value.split("T");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let guess = desired;
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));
    const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const represented = Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour),
      Number(p.minute),
    );
    guess += desired - represented;
  }
  return new Date(guess).toISOString();
}
function Field({
  label,
  hint,
  required,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={`p5-field${wide ? " p5-field-wide" : ""}`}>
      <span>
        {label}
        {required && <i> *</i>}
      </span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
function CardHeading({
  icon,
  title,
  text,
  action,
}: {
  icon: string;
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="p5-card-heading">
      <div className="p5-heading-icon">{icon}</div>
      <div>
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
      {action}
    </div>
  );
}
function Overview({
  airline,
  flights,
  rooms,
  reservations,
  profile,
  onOpen,
  onRefresh,
  busy,
}: {
  airline: boolean;
  flights: Flight[];
  rooms: HotelRoom[];
  reservations: HotelReservation[];
  profile: ProviderAirline | ProviderHotel | null;
  onOpen: (tab: Tab) => void;
  onRefresh: () => void;
  busy: boolean;
}) {
  const upcoming = airline
    ? flights.filter((f) => f.status === "scheduled").length
    : reservations.filter((r) => ["confirmed", "held"].includes(r.status))
        .length;
  return (
    <>
      <div className="p5-welcome-banner">
        <div>
          <span className="provider5-eyebrow">
            {airline
              ? "✈ &nbsp; FLIGHT OPERATIONS"
              : "⌂ &nbsp; HOSPITALITY OPERATIONS"}
          </span>
          <h2>
            {airline
              ? "Your routes, at a glance."
              : "Your property, ready to welcome."}
          </h2>
          <p>
            {airline
              ? "Keep schedules, cabin inventory and passenger policies in sync."
              : "Manage rooms, availability and guest reservations from one place."}
          </p>
          <button
            className="p5-button p5-button-white"
            onClick={() => onOpen(airline ? "inventory" : "bookings")}
          >
            {airline ? "Manage flights" : "View reservations"} <span>→</span>
          </button>
        </div>
        <div className="p5-banner-art">
          {airline ? "✈" : "⌂"}
          <i>✦</i>
        </div>
      </div>
      <div className="p5-stat-grid">
        <Stat
          icon={airline ? "✈" : "▦"}
          label={airline ? "Scheduled flights" : "Active rooms"}
          value={
            airline
              ? flights.filter((f) => f.status === "scheduled").length
              : rooms.filter((r) => r.isActive !== false).length
          }
          foot={airline ? "in your inventory" : `of ${rooms.length} rooms`}
        />
        <Stat
          icon="▣"
          label={airline ? "Cabin capacity" : "Reservations"}
          value={
            airline
              ? flights.reduce(
                  (sum, f) =>
                    sum + f.cabins.reduce((s, c) => s + c.availableSeats, 0),
                  0,
                )
              : reservations.length
          }
          foot={
            airline ? "seats currently available" : "all reservation statuses"
          }
        />
        <Stat
          icon="◷"
          label={airline ? "Upcoming flights" : "Upcoming stays"}
          value={upcoming}
          foot="active and confirmed"
        />
        <Stat
          icon="★"
          label="Provider status"
          value="Active"
          foot="visible to travelers"
          positive
        />
      </div>
      <div className="p5-two-col">
        <section className="p5-card p5-quick-card">
          <CardHeading
            icon="↗"
            title="Quick actions"
            text="Jump back into the work you do most."
          />
          {(airline
            ? [
                [
                  "＋",
                  "Create a flight",
                  "Add a new route and cabin inventory",
                  "inventory",
                ],
                [
                  "▤",
                  "Update policies",
                  "Review baggage and refund tiers",
                  "policies",
                ],
                [
                  "▣",
                  "Passenger lists",
                  "View bookings and export CSV",
                  "bookings",
                ],
              ]
            : [
                ["＋", "Add a room", "Expand your room inventory", "inventory"],
                [
                  "▦",
                  "Manage availability",
                  "Open or block nights by date",
                  "inventory",
                ],
                [
                  "▣",
                  "Guest reservations",
                  "See upcoming and past stays",
                  "bookings",
                ],
              ]
          ).map(([icon, title, desc, tab]) => (
            <button
              className="p5-quick-link"
              key={title}
              onClick={() => onOpen(tab as Tab)}
            >
              <span>{icon}</span>
              <div>
                <b>{title}</b>
                <small>{desc}</small>
              </div>
              <i>→</i>
            </button>
          ))}
        </section>
        <section className="p5-card p5-health-card">
          <CardHeading
            icon="◉"
            title="Workspace health"
            text="Your provider is connected and ready."
          />
          {[
            "Provider assignment verified",
            "Role-protected access",
            "Ready for updates",
          ].map((text, i) => (
            <div className="p5-health-row" key={text}>
              <span className="p5-health-check">✓</span>
              <div>
                <b>{text}</b>
                <small>
                  {i === 0
                    ? `Only ${profile?.name} is available in this workspace.`
                    : i === 1
                      ? "Every update is checked by the platform API."
                      : "Changes appear after the service confirms them."}
                </small>
              </div>
            </div>
          ))}
          <button
            className="p5-button p5-button-light"
            disabled={busy}
            onClick={onRefresh}
          >
            ↻ &nbsp;Refresh workspace
          </button>
        </section>
      </div>
    </>
  );
}
function Stat({
  icon,
  label,
  value,
  foot,
  positive,
}: {
  icon: string;
  label: string;
  value: string | number;
  foot: string;
  positive?: boolean;
}) {
  return (
    <div className="p5-card p5-stat">
      <span className="p5-stat-icon">{icon}</span>
      <small>{label}</small>
      <strong className={positive ? "p5-positive-text" : ""}>{value}</strong>
      <span>
        {positive && <i className="p5-live-dot" />}
        {foot}
      </span>
    </div>
  );
}
function PolicyTiers({
  label,
  rules,
  setRules,
  thresholdKey,
}: {
  label: string;
  rules: PolicyTier[];
  setRules: (v: PolicyTier[]) => void;
  thresholdKey: "hoursBeforeDeparture" | "hoursBeforeCheckIn";
}) {
  return (
    <div className="p5-tier-block">
      <div className="p5-tier-head">
        <div>
          <h3>{label}</h3>
          <small>Higher thresholds are checked first.</small>
        </div>
        <button
          type="button"
          className="p5-button p5-button-light"
          onClick={() =>
            setRules([
              ...rules,
              { [thresholdKey]: "0", refundPercentage: "25" },
            ])
          }
        >
          ＋ Add tier
        </button>
      </div>
      {rules.map((rule, index) => (
        <div className="p5-tier-row" key={index}>
          <Field label="Threshold (days)">
            <input
              type="number"
              min="0"
              required
              value={rule[thresholdKey] ? Number(rule[thresholdKey]) / 24 : ""}
              onChange={(e) =>
                setRules(
                  rules.map((item, i) =>
                    i === index
                      ? { ...item, [thresholdKey]: e.target.value === "" ? "" : String(Number(e.target.value) * 24) }
                      : item,
                  ),
                )
              }
            />
          </Field>
          <Field label="Refund">
            <div className="p5-input-suffix">
              <input
                type="number"
                min="0"
                max="100"
                required
                value={rule.refundPercentage}
                onChange={(e) =>
                  setRules(
                    rules.map((item, i) =>
                      i === index
                        ? { ...item, refundPercentage: e.target.value }
                        : item,
                    ),
                  )
                }
              />
              <span>%</span>
            </div>
          </Field>
          <button
            type="button"
            className="p5-icon-button danger"
            aria-label="Remove tier"
            disabled={rules.length <= 1}
            onClick={() => setRules(rules.filter((_, i) => i !== index))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
function MediaUpload({
  label,
  helper,
  image,
  busy,
  onFile,
}: {
  label: string;
  helper: string;
  image?: string;
  busy: boolean;
  onFile: (file?: File) => void;
}) {
  return (
    <div className="p5-media">
      <div>
        <h3>{label}</h3>
        <small>{busy ? "Uploading and validating image…" : helper}</small>
      </div>
      {image && <Image src={image} width={640} height={480} unoptimized alt={`${label} preview`} />}
      <label className="p5-button p5-button-light p5-upload-button">
        {busy ? "Uploading…" : image ? "Replace image" : "Choose image"}
        <input
          type="file"
          accept="image/png,image/jpeg"
          disabled={busy}
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </label>
      {busy && (
        <div
          className="p5-progress-track"
          role="progressbar"
          aria-label="Uploading image"
        >
          <i />
        </div>
      )}
    </div>
  );
}
function HotelPhotos({
  hotel,
  busy,
  onFile,
  onRemove,
}: {
  hotel: ProviderHotel;
  busy: boolean;
  onFile: (file?: File) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="p5-photos">
      <div className="p5-tier-head">
        <div>
          <h3>Hotel photos</h3>
          <small>
            {busy
              ? "Uploading and validating image…"
              : `JPG or PNG · up to 5 MB each · up to 5 photos (${hotel.images?.length ?? 0}/5)`}
          </small>
        </div>
        {(hotel.images?.length ?? 0) < 5 && (
          <label className="p5-button p5-button-light p5-upload-button">
            {busy ? "Uploading…" : "＋ Add photo"}
            <input
              type="file"
              accept="image/png,image/jpeg"
              disabled={busy}
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </label>
        )}
      </div>
      {busy && (
        <div
          className="p5-progress-track"
          role="progressbar"
          aria-label="Uploading image"
        >
          <i />
        </div>
      )}
      {hotel.images?.length ? (
        <div className="p5-photo-grid">
          {hotel.images.map((image, index) => (
            <div key={image._id ?? image.imageUrl}>
              <Image
                src={image.imageUrl}
                width={1200}
                height={800}
                unoptimized
                alt={`${hotel.name} photo ${index + 1}`}
              />
              <button
                type="button"
                aria-label="Remove photo"
                onClick={() => image._id && onRemove(image._id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="p5-photo-empty">
          Add clear photos to help guests picture their stay.
        </div>
      )}
    </div>
  );
}

function AirlineInventory({
  flights,
  airports,
  form,
  setForm,
  cabin,
  setCabin,
  airportList,
  busy,
  onCreate,
  onCancel,
  onExport,
  onCabin,
  onSchedule,
}: {
  flights: Flight[];
  airports: Record<string, Airport>;
  form: {
    flightNumber: string;
    originAirportId: string;
    destinationAirportId: string;
    departureLocal: string;
    arrivalLocal: string;
  };
  setForm: (v: typeof form) => void;
  cabin: {
    class: string;
    capacity: string;
    price: string;
    freeBaggageCount: string;
    maxWeightKgPerBag: string;
  };
  setCabin: (v: typeof cabin) => void;
  airportList: Airport[];
  busy: boolean;
  onCreate: (e: React.FormEvent) => void;
  onCancel: (f: Flight) => void;
  onExport: (id: string) => void;
  onCabin: (f: Flight, c: Record<string, unknown>) => void;
  onSchedule: (f: Flight, t: { departure: string; arrival: string }) => void;
}) {
  const flightPage = useListPagination(flights);
  const [editing, setEditing] = useState("");
  const [edit, setEdit] = useState({
    class: "business",
    capacity: "24",
    price: "320",
    freeBaggageCount: "2",
    maxWeightKgPerBag: "32",
  });
  const [schedule, setSchedule] = useState({ departure: "", arrival: "" });
  return (
    <div className="p5-stack">
      <form className="p5-card p5-form" onSubmit={onCreate}>
        <CardHeading
          icon="＋"
          title="Schedule a flight"
          text="Flight times use local airport time. Cabin details are saved with the schedule."
        />
        <div className="p5-form-grid">
          <Field label="Flight number" required>
            <input
              required
              minLength={2}
              maxLength={12}
              pattern="[A-Za-z0-9-]+"
              placeholder="NP204"
              value={form.flightNumber}
              onChange={(e) =>
                setForm({ ...form, flightNumber: e.target.value })
              }
            />
          </Field>
          <Field label="Origin airport" required>
            <select
              required
              value={form.originAirportId}
              onChange={(e) =>
                setForm({ ...form, originAirportId: e.target.value })
              }
            >
              <option value="">Select airport</option>
              {airportList.map((a) => (
                <option key={idOf(a)} value={idOf(a)}>
                  {a.iataCode ?? a.code} · {a.name} — {a.city}
                </option>
              ))}
            </select>
            <small>
              {airports[form.originAirportId]?.timeZone ?? "Airport time zone"}
            </small>
          </Field>
          <Field label="Destination airport" required>
            <select
              required
              value={form.destinationAirportId}
              onChange={(e) =>
                setForm({ ...form, destinationAirportId: e.target.value })
              }
            >
              <option value="">Select airport</option>
              {airportList.map((a) => (
                <option key={idOf(a)} value={idOf(a)}>
                  {a.iataCode ?? a.code} · {a.name} — {a.city}
                </option>
              ))}
            </select>
            <small>
              {airports[form.destinationAirportId]?.timeZone ??
                "Airport time zone"}
            </small>
          </Field>
          <Field label="Local departure" required>
            <input
              type="datetime-local"
              required
              value={form.departureLocal}
              onChange={(e) =>
                setForm({ ...form, departureLocal: e.target.value })
              }
            />
          </Field>
          <Field label="Local arrival" required>
            <input
              type="datetime-local"
              required
              value={form.arrivalLocal}
              onChange={(e) =>
                setForm({ ...form, arrivalLocal: e.target.value })
              }
            />
          </Field>
        </div>
        <h3 className="p5-section-label">Initial cabin</h3>
        <div className="p5-form-grid p5-form-grid-3">
          <Field label="Cabin class">
            <select
              value={cabin.class}
              onChange={(e) => setCabin({ ...cabin, class: e.target.value })}
            >
              {["economy", "premium_economy", "business", "first"].map((c) => (
                <option key={c} value={c}>
                  {c.replace("_", " ")}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Seats">
            <input
              type="number"
              min="1"
              required
              value={cabin.capacity}
              onChange={(e) => setCabin({ ...cabin, capacity: e.target.value })}
            />
          </Field>
          <Field label={`Price · ${PLATFORM_CURRENCY}`}>
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              value={cabin.price}
              onChange={(e) => setCabin({ ...cabin, price: e.target.value })}
            />
          </Field>
          <Field label="Free baggage pieces">
            <input
              type="number"
              min="0"
              required
              value={cabin.freeBaggageCount}
              onChange={(e) =>
                setCabin({ ...cabin, freeBaggageCount: e.target.value })
              }
            />
          </Field>
          <Field label="Max weight per bag · kg">
            <input
              type="number"
              min="0"
              step="0.1"
              required
              value={cabin.maxWeightKgPerBag}
              onChange={(e) =>
                setCabin({ ...cabin, maxWeightKgPerBag: e.target.value })
              }
            />
          </Field>
        </div>
        <div className="p5-form-actions">
          <small>
            Airport IDs and time zones come from seeded reference data.
          </small>
          <button className="p5-button p5-button-primary" disabled={busy}>
            {busy ? "Scheduling…" : "Schedule flight"} <span>→</span>
          </button>
        </div>
      </form>
      <section className="p5-card p5-table-card">
        <CardHeading
          icon="✈"
          title="Flight inventory"
          text="Cabin seats, held inventory and route schedule."
        />
        <div className="p5-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Flight</th>
                <th>Route</th>
                <th>Local schedule</th>
                <th>Cabins · remaining seats</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {flightPage.items.map((f) => (
                <Fragment key={idOf(f)}>
                  <tr>
                    <td>
                      <b>{f.flightNumber || "Flight"}</b>
                      <small>
                        {f.cabins.length} cabin
                        {f.cabins.length === 1 ? "" : "s"}
                      </small>
                    </td>
                    <td>
                      {airportLabel(f.originAirportId, airports)}
                      <span className="p5-route-arrow"> → </span>
                      {airportLabel(f.destinationAirportId, airports)}
                    </td>
                    <td>
                      <small>
                        {airportTime(
                          f.departureTime,
                          flightAirport(f.originAirportId, airports)?.timeZone,
                        )}
                      </small>
                      <small>
                        {airportTime(
                          f.arrivalTime,
                          flightAirport(f.destinationAirportId, airports)
                            ?.timeZone,
                        )}
                      </small>
                      <small className="p5-muted">
                        {flightAirport(f.originAirportId, airports)?.timeZone ??
                          "Origin local time"}
                      </small>
                      {f.status === "scheduled" && (
                        <button
                          className="p5-text-action"
                          onClick={() => {
                            setEditing(
                              editing === `schedule-${idOf(f)}`
                                ? ""
                                : `schedule-${idOf(f)}`,
                            );
                            setSchedule({
                              departure:
                                f.localDepartureTime?.slice(0, 16) ??
                                airportLocalInput(
                                  f.departureTime,
                                  flightAirport(f.originAirportId, airports)
                                    ?.timeZone,
                                ),
                              arrival:
                                f.localArrivalTime?.slice(0, 16) ??
                                airportLocalInput(
                                  f.arrivalTime,
                                  flightAirport(
                                    f.destinationAirportId,
                                    airports,
                                  )?.timeZone,
                                ),
                            });
                          }}
                        >
                          Edit schedule
                        </button>
                      )}
                    </td>
                    <td>
                      {f.cabins.map((c) => (
                        <div className="p5-cabin-line" key={c.class}>
                          <span>{c.class.replace("_", " ")}</span>
                          <b>
                            {c.availableSeats} / {c.capacity}
                          </b>
                          <small>
                            {Math.max(
                              0,
                              c.capacity - c.availableSeats - c.heldSeats,
                            )}{" "}
                            booked · {c.heldSeats} held · {money(c.price)}
                          </small>
                          {f.status === "scheduled" && (
                            <button
                              className="p5-text-action"
                              onClick={() => {
                                setEditing(
                                  editing === `${idOf(f)}:${c.class}`
                                    ? ""
                                    : `${idOf(f)}:${c.class}`,
                                );
                                setEdit({
                                  class: c.class,
                                  capacity: String(c.capacity),
                                  price: String(c.price),
                                  freeBaggageCount: String(c.freeBaggageCount),
                                  maxWeightKgPerBag: String(
                                    c.maxWeightKgPerBag,
                                  ),
                                });
                              }}
                            >
                              Edit cabin
                            </button>
                          )}
                          {f.status === "scheduled" &&
                            editing === `${idOf(f)}:${c.class}` && (
                              <div className="p5-inline-edit">
                                <input
                                  aria-label="Capacity"
                                  type="number"
                                  min={c.capacity - c.availableSeats}
                                  value={edit.capacity}
                                  onChange={(e) =>
                                    setEdit({
                                      ...edit,
                                      capacity: e.target.value,
                                    })
                                  }
                                />
                                <input
                                  aria-label="Price"
                                  type="number"
                                  min="0.01"
                                  step="0.01"
                                  value={edit.price}
                                  onChange={(e) =>
                                    setEdit({ ...edit, price: e.target.value })
                                  }
                                />
                                <button
                                  onClick={() => {
                                    if (c._id)
                                      onCabin(f, {
                                        capacity: Number(edit.capacity),
                                        price: Number(edit.price),
                                        freeBaggageCount: Number(
                                          edit.freeBaggageCount,
                                        ),
                                        maxWeightKgPerBag: Number(
                                          edit.maxWeightKgPerBag,
                                        ),
                                      });
                                    setEditing("");
                                  }}
                                >
                                  Save
                                </button>
                              </div>
                            )}
                        </div>
                      ))}
                      {f.status === "scheduled" && (
                        <div className="p5-add-cabin">
                          <select
                            aria-label="New cabin class"
                            value={edit.class}
                            onChange={(e) =>
                              setEdit({ ...edit, class: e.target.value })
                            }
                          >
                            {["economy", "premium_economy", "business", "first"]
                              .filter(
                                (c) => !f.cabins.some((x) => x.class === c),
                              )
                              .map((c) => (
                                <option key={c}>{c}</option>
                              ))}
                          </select>
                          <input
                            aria-label="New cabin seats"
                            type="number"
                            min="1"
                            placeholder="Seats"
                            value={edit.capacity}
                            onChange={(e) =>
                              setEdit({ ...edit, capacity: e.target.value })
                            }
                          />
                          <input
                            aria-label={`New cabin price ${PLATFORM_CURRENCY}`}
                            type="number"
                            min="0.01"
                            step="0.01"
                            placeholder={PLATFORM_CURRENCY}
                            value={edit.price}
                            onChange={(e) =>
                              setEdit({ ...edit, price: e.target.value })
                            }
                          />
                          <input
                            aria-label="Free baggage pieces"
                            type="number"
                            min="0"
                            placeholder="Free bags"
                            value={edit.freeBaggageCount}
                            onChange={(e) =>
                              setEdit({
                                ...edit,
                                freeBaggageCount: e.target.value,
                              })
                            }
                          />
                          <input
                            aria-label="Max bag weight kg"
                            type="number"
                            min="0"
                            step="0.1"
                            placeholder="kg / bag"
                            value={edit.maxWeightKgPerBag}
                            onChange={(e) =>
                              setEdit({
                                ...edit,
                                maxWeightKgPerBag: e.target.value,
                              })
                            }
                          />
                          <button
                            type="button"
                            className="p5-text-action"
                            disabled={f.cabins.length >= 4}
                            onClick={() =>
                              onCabin(f, {
                                class: edit.class,
                                capacity: Number(edit.capacity),
                                price: Number(edit.price),
                                freeBaggageCount: Number(edit.freeBaggageCount),
                                maxWeightKgPerBag: Number(
                                  edit.maxWeightKgPerBag,
                                ),
                                currency: PLATFORM_CURRENCY,
                              })
                            }
                          >
                            ＋ Add cabin
                          </button>
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`p5-status ${f.status === "scheduled" ? "green" : "muted"}`}
                      >
                        {f.status}
                      </span>
                    </td>
                    <td>
                      <button
                        className="p5-small-button"
                        onClick={() => onExport(idOf(f))}
                      >
                        CSV
                      </button>
                      {f.status === "scheduled" && (
                        <button
                          className="p5-small-button p5-danger-button"
                          onClick={() => onCancel(f)}
                        >
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                  {editing === `schedule-${idOf(f)}` && (
                    <tr key={`${idOf(f)}-schedule`}>
                      <td colSpan={6}>
                        <div className="p5-schedule-edit">
                          <b>Schedule change</b>
                          <span>
                            Airport changes are locked after a booking.
                            Confirmed passengers will be notified when this
                            update saves.
                          </span>
                          <input
                            aria-label="Local departure"
                            type="datetime-local"
                            value={schedule.departure}
                            onChange={(e) =>
                              setSchedule({
                                ...schedule,
                                departure: e.target.value,
                              })
                            }
                          />
                          <input
                            aria-label="Local arrival"
                            type="datetime-local"
                            value={schedule.arrival}
                            onChange={(e) =>
                              setSchedule({
                                ...schedule,
                                arrival: e.target.value,
                              })
                            }
                          />
                          <button
                            className="p5-small-button"
                            onClick={() => {
                              if (
                                !schedule.departure ||
                                !schedule.arrival ||
                                Date.parse(schedule.departure) >=
                                  Date.parse(schedule.arrival)
                              ) {
                                return;
                              }
                              if (
                                window.confirm(
                                  `Save schedule changes for ${f.flightNumber} and notify passengers?`,
                                )
                              ) {
                                onSchedule(f, schedule);
                                setEditing("");
                              }
                            }}
                          >
                            Confirm schedule change
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {flights.length === 0 && (
            <div className="p5-empty">
              No flights found for this airline yet. Schedule a flight above to
              get started.
            </div>
          )}
        </div>
        <PaginationControls page={flightPage.page} totalPages={flightPage.totalPages} onPage={flightPage.setPage} />
      </section>
    </div>
  );
}
function airportLabel(
  value: Airport | string,
  airports: Record<string, Airport>,
) {
  const airport = typeof value === "string" ? airports[value] : value;
  return airport
    ? `${airport.iataCode ?? airport.code ?? "—"} · ${airport.city}`
    : "Airport";
}
function flightAirport(
  value: Airport | string,
  airports: Record<string, Airport>,
) {
  return typeof value === "string" ? airports[value] : value;
}
function airportTime(value: string, zone?: string) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: zone || "UTC",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
function airportLocalInput(value: string, zone?: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const data = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${data.year}-${data.month}-${data.day}T${data.hour}:${data.minute}`;
}

function HotelInventory({
  rooms,
  busy,
  form,
  setForm,
  onCreate,
  onUpdate,
  onDelete,
  onDeactivate,
  range,
  setRange,
  calendar,
  onCalendar,
  availability,
  setAvailability,
  onAvailability,
}: {
  rooms: HotelRoom[];
  busy: boolean;
  form: {
    roomName: string;
    roomType: string;
    beds: string;
    capacity: string;
    pricePerNight: string;
    amenities: string;
  };
  setForm: (v: typeof form) => void;
  onCreate: (e: React.FormEvent) => void;
  onUpdate: (r: HotelRoom, b: Record<string, unknown>) => void;
  onDelete: (r: HotelRoom) => void;
  onDeactivate: (r: HotelRoom) => void;
  range: { start: string; end: string };
  setRange: (v: typeof range) => void;
  calendar: CalendarSlot[];
  onCalendar: () => void;
  availability: {
    roomId: string;
    date: string;
    endDate: string;
    isBlocked: boolean;
  };
  setAvailability: (v: typeof availability) => void;
  onAvailability: (e: React.FormEvent) => void;
}) {
  const roomPage = useListPagination(rooms);
  const calendarPage = useListPagination(calendar);
  const [editing, setEditing] = useState("");
  const [edit, setEdit] = useState({
    roomName: "",
    roomType: "",
    beds: "1",
    capacity: "2",
    pricePerNight: "100",
    amenities: "",
  });
  return (
    <div className="p5-stack">
      <form className="p5-card p5-form" onSubmit={onCreate}>
        <CardHeading
          icon="＋"
          title="Add a room"
          text="Use a unique room name or number for each space."
        />
        <div className="p5-form-grid p5-form-grid-3">
          <Field label="Room name / number" required>
            <input
              required
              placeholder="Room 101"
              value={form.roomName}
              onChange={(e) => setForm({ ...form, roomName: e.target.value })}
            />
          </Field>
          <Field label="Room type" required>
            <input
              required
              placeholder="Deluxe Double"
              value={form.roomType}
              onChange={(e) => setForm({ ...form, roomType: e.target.value })}
            />
          </Field>
          <Field label="Beds">
            <input
              type="number"
              min="1"
              required
              value={form.beds}
              onChange={(e) => setForm({ ...form, beds: e.target.value })}
            />
          </Field>
          <Field label="Guest occupancy">
            <input
              type="number"
              min="1"
              required
              value={form.capacity}
              onChange={(e) => setForm({ ...form, capacity: e.target.value })}
            />
          </Field>
          <Field label={`Nightly price · ${PLATFORM_CURRENCY}`}>
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              value={form.pricePerNight}
              onChange={(e) =>
                setForm({ ...form, pricePerNight: e.target.value })
              }
            />
          </Field>
          <Field label="Amenities" hint="Comma-separated">
            <input
              value={form.amenities}
              onChange={(e) => setForm({ ...form, amenities: e.target.value })}
            />
          </Field>
        </div>
        <div className="p5-form-actions">
          <small>Room names must be unique within this hotel.</small>
          <button className="p5-button p5-button-primary" disabled={busy}>
            Add room <span>→</span>
          </button>
        </div>
      </form>
      <section className="p5-card p5-table-card">
        <CardHeading
          icon="▦"
          title="Room inventory"
          text="Edit room details or deactivate rooms with no active reservations."
        />
        <div className="p5-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Room</th>
                <th>Type</th>
                <th>Occupancy</th>
                <th>Nightly rate</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {roomPage.items.map((r) => (
                <Fragment key={idOf(r)}>
                  <tr>
                    <td>
                      <b>{r.roomName}</b>
                      <small>
                        {r.beds} bed{r.beds === 1 ? "" : "s"}
                      </small>
                    </td>
                    <td>{r.roomType}</td>
                    <td>Up to {r.capacity}</td>
                    <td>{money(r.pricePerNight)}</td>
                    <td>
                      <span
                        className={`p5-status ${r.isActive === false ? "muted" : "green"}`}
                      >
                        {r.isActive === false ? "inactive" : "active"}
                      </span>
                    </td>
                    <td>
                      <button
                        className="p5-small-button"
                        disabled={r.isActive === false}
                        onClick={() => {
                          setEditing(editing === idOf(r) ? "" : idOf(r));
                          setEdit({
                            roomName: r.roomName,
                            roomType: r.roomType,
                            beds: String(r.beds),
                            capacity: String(r.capacity),
                            pricePerNight: String(r.pricePerNight),
                            amenities: (r.amenities ?? []).join(", "),
                          });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        className="p5-small-button p5-danger-button"
                        disabled={r.isActive === false}
                        onClick={() => onDeactivate(r)}
                      >
                        Deactivate
                      </button>
                      <button
                        className="p5-small-button p5-danger-button"
                        disabled={busy}
                        onClick={() => onDelete(r)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                  {editing === idOf(r) && (
                    <tr key={`${idOf(r)}-edit`}>
                      <td colSpan={6}>
                        <div className="p5-room-edit">
                          <input
                            aria-label="Room name"
                            value={edit.roomName}
                            onChange={(e) =>
                              setEdit({ ...edit, roomName: e.target.value })
                            }
                          />
                          <input
                            aria-label="Room type"
                            value={edit.roomType}
                            onChange={(e) =>
                              setEdit({ ...edit, roomType: e.target.value })
                            }
                          />
                          <input
                            aria-label="Beds"
                            type="number"
                            min="1"
                            value={edit.beds}
                            onChange={(e) =>
                              setEdit({ ...edit, beds: e.target.value })
                            }
                          />
                          <input
                            aria-label="Occupancy"
                            type="number"
                            min="1"
                            value={edit.capacity}
                            onChange={(e) =>
                              setEdit({ ...edit, capacity: e.target.value })
                            }
                          />
                          <input
                            aria-label="Nightly price"
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={edit.pricePerNight}
                            onChange={(e) =>
                              setEdit({
                                ...edit,
                                pricePerNight: e.target.value,
                              })
                            }
                          />
                          <input
                            aria-label="Amenities"
                            value={edit.amenities}
                            onChange={(e) =>
                              setEdit({ ...edit, amenities: e.target.value })
                            }
                          />
                          <button
                            className="p5-small-button"
                            onClick={() => {
                              onUpdate(r, {
                                roomName: edit.roomName,
                                roomType: edit.roomType,
                                beds: Number(edit.beds),
                                capacity: Number(edit.capacity),
                                pricePerNight: Number(edit.pricePerNight),
                                amenities: edit.amenities
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              });
                              setEditing("");
                            }}
                          >
                            Save room
                          </button>
                        </div>
                        <form className="p5-block-form" onSubmit={event => {
                          event.preventDefault();
                          const formData = new FormData(event.currentTarget);
                          const start = String(formData.get("start"));
                          const end = String(formData.get("end"));
                          onUpdate(r, { bookableRanges: [...(r.bookableRanges ?? []), { start, end }] });
                        }}>
                          <h3>Bookable nights</h3>
                          {!r.bookableRanges?.length && <p>All nights are open unless blocked. Adding a range restricts booking to the listed dates.</p>}
                          {r.bookableRanges?.map((range, index) => (
                            <p key={range.start}>{range.start} through {range.end}{" "}
                              <button type="button" className="p5-small-button" disabled={busy} onClick={() => {
                                if (window.confirm(r.bookableRanges?.length === 1
                                  ? "Remove this restriction and open all unblocked nights?"
                                  : "Remove this bookable date range?")) {
                                  onUpdate(r, { bookableRanges: r.bookableRanges?.filter((_, i) => i !== index) });
                                }
                              }}>Remove range</button>
                            </p>
                          ))}
                          <div className="p5-form-grid">
                            <Field label="First night"><input name="start" type="date" required /></Field>
                            <Field label="Last night"><input name="end" type="date" required /></Field>
                          </div>
                          <button className="p5-small-button" disabled={busy}>Add date range</button>
                        </form>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {rooms.length === 0 && (
            <div className="p5-empty">
              No rooms yet. Add your first room above.
            </div>
          )}
        </div>
        <PaginationControls page={roomPage.page} totalPages={roomPage.totalPages} onPage={roomPage.setPage} />
      </section>
      <section className="p5-card p5-form">
        <CardHeading
          icon="▦"
          title="Availability calendar"
          text="See room status by night. Booked nights include their reservation reference."
        />
        <div className="p5-calendar-controls">
          <Field label="From">
            <input
              type="date"
              value={range.start}
              onChange={(e) => setRange({ ...range, start: e.target.value })}
            />
          </Field>
          <Field label="Through">
            <input
              type="date"
              value={range.end}
              onChange={(e) => setRange({ ...range, end: e.target.value })}
            />
          </Field>
          <button
            type="button"
            className="p5-button p5-button-light"
            onClick={onCalendar}
          >
            Load dates
          </button>
        </div>
        {calendar.length > 0 && (
          <div className="p5-calendar-grid">
            {calendarPage.items.map((s) => (
              <div
                key={`${s.roomId}-${s.date}`}
                className={`p5-calendar-cell ${s.status}`}
              >
                <b>{s.roomName}</b>
                <small>{dateText(s.date)}</small>
                <span>
                  {s.status === "booked"
                    ? `Booked · ${s.bookingReference ?? "reservation"}`
                    : s.status}
                </span>
              </div>
            ))}
          </div>
        )}
        <PaginationControls page={calendarPage.page} totalPages={calendarPage.totalPages} onPage={calendarPage.setPage} />
        <form className="p5-block-form" onSubmit={onAvailability}>
          <h3 className="p5-section-label">Block or open a date range</h3>
          <div className="p5-form-grid p5-form-grid-3">
            <Field label="Room">
              <select
                required
                value={availability.roomId}
                onChange={(e) =>
                  setAvailability({ ...availability, roomId: e.target.value })
                }
              >
                {rooms.map((r) => (
                  <option key={idOf(r)} value={idOf(r)}>
                    {r.roomName} · {r.roomType}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="From">
              <input
                type="date"
                required
                value={availability.date}
                onChange={(e) =>
                  setAvailability({ ...availability, date: e.target.value })
                }
              />
            </Field>
            <Field label="Through (optional)">
              <input
                type="date"
                value={availability.endDate}
                onChange={(e) =>
                  setAvailability({ ...availability, endDate: e.target.value })
                }
              />
            </Field>
          </div>
          <div className="p5-inline-controls">
            <label>
              <input
                type="checkbox"
                checked={availability.isBlocked}
                onChange={(e) =>
                  setAvailability({
                    ...availability,
                    isBlocked: e.target.checked,
                  })
                }
              />{" "}
              Block these nights
            </label>
            <button
              className="p5-button p5-button-primary"
              disabled={busy || !rooms.length}
            >
              Save availability
            </button>
          </div>
          <small className="p5-helper-note">
            The service rejects blocks that overlap active or confirmed
            reservations.
          </small>
        </form>
      </section>
    </div>
  );
}
function AirlineBookings({
  flights,
  bookings,
  onOpen,
  onExport,
}: {
  flights: Flight[];
  bookings: Record<string, Record<string, unknown>[]>;
  onOpen: (f: Flight) => void;
  onExport: (id: string) => void;
}) {
  const flightPage = useListPagination(flights);
  const [passengerPages, setPassengerPages] = useState<Record<string, number>>({});
  return (
    <section className="p5-card p5-table-card">
      <CardHeading
        icon="▣"
        title="Passenger manifests"
        text="Confirmed and cancelled passenger rows, with remaining seats by cabin."
      />
      {flights.length === 0 ? (
        <div className="p5-empty">No flight bookings to show yet.</div>
      ) : (
        flightPage.items.map((f) => {
          const flightId = idOf(f);
          const passengerRows = bookings[flightId] ?? [];
          const passengerTotalPages = Math.max(1, Math.ceil(passengerRows.length / DASHBOARD_PAGE_SIZE));
          const passengerPage = Math.min(passengerPages[flightId] ?? 1, passengerTotalPages);
          const visiblePassengers = passengerRows.slice((passengerPage - 1) * DASHBOARD_PAGE_SIZE, passengerPage * DASHBOARD_PAGE_SIZE);
          return (
          <div className="p5-manifest" key={idOf(f)}>
            <div className="p5-manifest-head">
              <div>
                <b>{f.flightNumber}</b>
                <span>
                  {airportLabel(f.originAirportId, {})} →{" "}
                  {airportLabel(f.destinationAirportId, {})} ·{" "}
                  {dateText(f.departureTime)}
                </span>
              </div>
              <button
                className="p5-button p5-button-light"
                onClick={() => onOpen(f)}
              >
                Load passengers
              </button>
              <button
                className="p5-small-button"
                onClick={() => onExport(idOf(f))}
              >
                ↓ CSV
              </button>
            </div>
            <div className="p5-seat-chips">
              {f.cabins.map((c) => (
                <span key={c.class}>
                  {c.class.replace("_", " ")} <b>{c.availableSeats}</b>{" "}
                  remaining · {c.heldSeats} held
                </span>
              ))}
            </div>
            {passengerRows.length ? (
              <>
                <div className="p5-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Passenger</th>
                        <th>Booking reference</th>
                        <th>Cabin</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePassengers.map((b, i) => (
                        <tr key={String(b._id ?? i)}>
                          <td>
                            {String(b.passengerName ?? b.name ?? "Traveler")}
                          </td>
                          <td>
                            {String(b.bookingReference ?? b.reference ?? "—")}
                          </td>
                          <td>{String(b.cabinClass ?? b.cabin ?? "—")}</td>
                          <td>
                            <span
                              className={`p5-status ${b.status === "confirmed" ? "green" : "muted"}`}
                            >
                              {String(b.status ?? "unknown")}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationControls page={passengerPage} totalPages={passengerTotalPages} onPage={(next) => setPassengerPages((current) => ({ ...current, [flightId]: next }))} />
              </>
            ) : (
              <p className="p5-empty compact">
                {bookings[flightId]
                  ? "No passenger rows for this flight."
                  : "Load passenger list to view rows."}
              </p>
            )}
          </div>
          );
        })
      )}
      <PaginationControls page={flightPage.page} totalPages={flightPage.totalPages} onPage={flightPage.setPage} />
    </section>
  );
}
function HotelReservations({
  reservations,
}: {
  reservations: HotelReservation[];
}) {
  const [groupPages, setGroupPages] = useState<Record<string, number>>({});
  const groups = [
    {
      title: "Upcoming",
      items: reservations.filter(
        (r) =>
          new Date(`${r.checkOut}T23:59:59`) > new Date() &&
          ["confirmed", "held"].includes(r.status),
      ),
    },
    {
      title: "Past",
      items: reservations.filter(
        (r) =>
          new Date(`${r.checkOut}T23:59:59`) < new Date() &&
          ["confirmed", "completed"].includes(r.status),
      ),
    },
    {
      title: "Cancelled",
      items: reservations.filter((r) => r.status === "cancelled"),
    },
    {
      title: "Other statuses",
      items: reservations.filter((r) =>
        ["failed", "expired"].includes(r.status),
      ),
    },
  ];
  return (
    <div className="p5-stack">
      {groups.map((group) => {
        const totalPages = Math.max(1, Math.ceil(group.items.length / DASHBOARD_PAGE_SIZE));
        const page = Math.min(groupPages[group.title] ?? 1, totalPages);
        const visibleItems = group.items.slice((page - 1) * DASHBOARD_PAGE_SIZE, page * DASHBOARD_PAGE_SIZE);
        return (
        <section className="p5-card p5-table-card" key={group.title}>
          <CardHeading
            icon="▣"
            title={`${group.title} reservations`}
            text={`${group.items.length} reservation${group.items.length === 1 ? "" : "s"} for your property.`}
          />
          {group.items.length ? (
            <div className="p5-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Reference / guest</th>
                    <th>Stay</th>
                    <th>Rooms</th>
                    <th>Guests</th>
                    <th>Total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((r, i) => (
                    <tr key={idOf(r) || i}>
                      <td>
                        <b>{r.bookingReference ?? "Reservation"}</b>
                        <small>
                          {r.user?.name ??
                            (typeof r.userId === "object"
                              ? r.userId.name
                              : undefined) ??
                            r.user?.email ??
                            "Guest"}
                        </small>
                      </td>
                      <td>
                        {dateText(r.checkIn)} – {dateText(r.checkOut)}
                      </td>
                      <td>
                        {r.rooms
                          ?.map(
                            (room) => room.roomName ?? room.roomType ?? "Room",
                          )
                          .join(", ") || `${r.rooms?.length ?? 0} room(s)`}
                      </td>
                      <td>{r.guests ?? "—"}</td>
                      <td>{money(r.totalPrice ?? r.quotedTotal ?? 0)}</td>
                      <td>
                        <span
                          className={`p5-status ${r.status === "confirmed" ? "green" : "muted"}`}
                        >
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p5-empty">
              No {group.title.toLowerCase()} reservations.
            </div>
          )}
          <PaginationControls page={page} totalPages={totalPages} onPage={(next) => setGroupPages((current) => ({ ...current, [group.title]: next }))} />
        </section>
        );
      })}
    </div>
  );
}
