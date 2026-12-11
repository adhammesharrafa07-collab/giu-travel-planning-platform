"use client";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiRequestError, api, demoMode } from "@/lib/api";
import { loginHref, isAuthenticationError } from "@/lib/auth";
import { PrivateResourceFeedback } from "@/components/private-resource-feedback";
import { itineraries, tripPath, type Mutation } from "./api";
import { categories, cities, cityName, countries, countryName, currencies, money, type Category, type Entry, type Filters, type Result, type Summary, type Trip, type TripInput } from "./model";
import { FlightSearch, HotelSearch } from "./search";
import { flightsApi } from "@/features/flights/api";
import type { Booking as FlightBooking } from "@/features/flights/model";
import { hotelApi, type HotelBooking } from "@/lib/hotels";
import { PLATFORM_CURRENCY } from '@/lib/currency';

type Save = (action: Mutation) => Promise<Trip | undefined>;
const value = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const codes = (trip: Trip) => trip.countryCodes?.length ? trip.countryCodes : [trip.countryCode];
const href = (id: string, pub = false) => "/itineraries/" + (pub ? "explore/" : "") + id;
const options = (rows: readonly (readonly [string, string, ...string[]])[]) =>
  rows.map(([id, label]) => <option key={id} value={id}>{label}</option>);
function ErrorText({ error }: { error: unknown }) {
  return error ? <p className="trip-error" role="alert">{error instanceof Error ? error.message : "Try again."}</p> : null;
}
const errorText = (error: unknown) => error instanceof Error ? error.message : "Try again.";
export function Pager({ page, total, setPage }: { page: number; total: number; setPage: (page: number) => void }) {
  return total > 1 ? <nav className="trip-actions" aria-label="Pages">
    <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>{page} of {total}</span>
    <button disabled={page >= total} onClick={() => setPage(page + 1)}>Next</button>
  </nav> : null;
}
function Form({ children, label, save, reset }: {
  children: ReactNode; label: string; save: (data: FormData) => Promise<unknown>; reset?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(undefined);
    try { if (await save(new FormData(form)) && reset) form.reset(); }
    catch (error) { setError(error); }
    finally { setBusy(false); }
  }
  return <form className="trip-form" onSubmit={submit}><fieldset disabled={busy} className="trip-form">
    {children}<div><button>{busy ? "Working…" : label}</button></div>
  </fieldset><ErrorText error={error} /></form>;
}
function TripFields({ trip, save }: { trip?: Trip; save: (input: TripInput) => Promise<unknown> }) {
  return <Form label={trip ? "Save itinerary" : "Create itinerary"} save={(data) => {
    const title = value(data, "title");
    const countryCodes = data.getAll("countries").map(String);
    if (!title || !countryCodes.length) throw new Error(!title ? "Enter a title." : "Choose at least one country.");
    return save({ title, countryCodes, startDate: value(data, "start"), visibility: value(data, "visibility") as TripInput["visibility"] });
  }}>
    <div className="trip-fields">
      <label>Title<input name="title" required maxLength={100} defaultValue={trip?.title} /></label>
      <label>Start date<input name="start" type="date" required defaultValue={trip?.startDate} /></label>
      <label>Visibility<select name="visibility" defaultValue={trip?.visibility ?? "private"}><option value="private">Private</option><option value="public">Public</option></select></label>
    </div>
    <fieldset><legend>Countries</legend><div className="trip-checks">
      {countries.map(([code, name]) => <label key={code}><input type="checkbox" name="countries" value={code} defaultChecked={trip && codes(trip).includes(code)} />{name}</label>)}
    </div></fieldset>
  </Form>;
}
export function TripList({ pub = false }: { pub?: boolean }) {
  const router = useRouter();
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<unknown>();
  const [page, setPage] = useState(1);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set());
  const [attempt, retry] = useState(0);
  const [filters, setFilters] = useState<Filters>({ q: "", duration: 0, countryCode: "", cityId: "" });
  useEffect(() => {
    let active = true;
    setResult(undefined);
    setError(undefined);
    itineraries.list(page, pub ? filters : undefined).then(
      (data) => { if (active) setResult(data); }, (error) => { if (active) setError(error); },
    );
    return () => { active = false; };
  }, [filters, page, pub, attempt]);
  useEffect(() => {
    if (!pub) return;
    let active = true;
    itineraries.favoriteList().then(data => { if (active) setFavoriteIds(new Set(data.results.map(trip => trip._id))); }).catch(() => { if (active) setFavoriteIds(new Set()); });
    return () => { active = false; };
  }, [pub, attempt]);
  async function toggleFavorite(trip: Trip) {
    try { await api.currentUser(); }
    catch (cause) {
      if (isAuthenticationError(cause)) { router.push(loginHref(href(trip._id, true))); return; }
      setError(cause); return;
    }
    const favorite = !favoriteIds.has(trip._id);
    try {
      await itineraries.setFavorite(trip._id, favorite);
      setFavoriteIds(current => { const next = new Set(current); if (favorite) next.add(trip._id); else next.delete(trip._id); return next; });
    } catch (cause) { setError(cause); }
  }
  return <><h1>{pub ? "Explore itineraries" : "My itineraries"}</h1>
    {pub && <section className="trip-panel"><Form label="Search itineraries" save={async (data) => {
      const minDays = Number(value(data, "minDays"));
      const maxDays = Number(value(data, "maxDays"));
      if (maxDays && minDays > maxDays) throw new Error("Minimum days cannot exceed maximum days.");
      setFilters({ q: value(data, "q"), duration: 0, minDays, maxDays, countryCode: value(data, "country"), cityId: value(data, "city") });
      setPage(1);
    }}><div className="trip-fields">
      <label>Keyword<input name="q" type="search" /></label>
      <label>Minimum days<input name="minDays" type="number" min={1} max={60} /></label>
      <label>Maximum days<input name="maxDays"  type="number" min={1} max={60} /></label>
      <label>Country<select name="country"><option value="">All countries</option>{options(countries)}</select></label>
      <label>City<select name="city"><option value="">All cities</option>{options(cities)}</select></label>
    </div></Form></section>}
    {error ? <>{pub ? <ErrorText error={error} /> : <PrivateResourceFeedback resource="itinerary" error={error} returnTo="/itineraries" />}
      <button onClick={() => retry(attempt + 1)}>Try again</button></> : !result ? <p role="status">Loading itineraries…</p> : <>
      {!pub && <details className="trip-panel"><summary>Create an itinerary</summary><TripFields save={async (body) => {
        const trip = await itineraries.mutate({ method: "POST", path: "/itineraries", body });
        router.push(href(trip._id));
      }} /></details>}
      {!result.results.length && <p>{pub ? "No itineraries match your search." : "You haven’t created any itineraries yet."}</p>}
      <div className="trip-grid">{result.results.map((trip) => <article key={trip._id} className="trip-panel">
        <h2><Link href={href(trip._id, pub)}>{trip.title}</Link></h2>
        <p>{codes(trip).map(countryName).join(", ")}</p><p>{trip.startDate} · {trip.dayCount ?? trip.days.length} days · {trip.visibility === "public" ? "Public" : "Private"}</p>
        {pub && <button type="button" aria-pressed={favoriteIds.has(trip._id)} onClick={() => void toggleFavorite(trip)}>{favoriteIds.has(trip._id) ? "♥ Saved" : "♡ Save itinerary"}</button>}
      </article>)}</div>
      <Pager page={page} total={result.pagination.totalPages} setPage={setPage} />
    </>}
  </>;
}

function Remove({ save, path, name }: { save: Save; path: string; name: string }) {
  return <button type="button" className="trip-danger" onClick={() => {
    if (window.confirm("Delete " + name + "?")) void save({ method: "DELETE", path });
  }}>Delete {name}</button>;
}
function DayForm({ initial, path, save }: { initial?: Trip["days"][number]; path: string; save: Save }) {
  return <Form label={initial ? "Save day" : "Add day"} reset={!initial} save={(data) => save({
    method: initial ? "PATCH" : "POST", path, body: { cityId: value(data, "city"), notes: value(data, "notes") },
  })}>
    <label>City<select name="city" required defaultValue={initial?.cityId ?? ""}><option value="">Choose a city</option>{options(cities)}</select></label>
    <label>Notes<textarea name="notes" defaultValue={initial?.notes} /></label>
  </Form>;
}
function MoneyForm({ initial, currency, label, save, children }: {
  initial?: { amount: string; currency: string; description: string }; currency: string; label: string;
  save: (data: FormData, entry: { amount: number; currency: string; description: string }) => Promise<unknown>; children?: ReactNode;
}) {
  return <Form label={label} reset={!initial} save={(data) => save(data, {
    amount: Number(value(data, "amount")), currency: value(data, "currency"), description: value(data, "description"),
  })}>
    {children}<label>Description<input name="description" required defaultValue={initial?.description} /></label>
    <label>Amount<input name="amount" type="number" min={0} max="9007199254.740991" step="0.000001" required defaultValue={initial?.amount} /></label>
    <label>Currency<select name="currency" defaultValue={initial?.currency || currency}>{currencies.map((code) => <option key={code}>{code}</option>)}</select></label>
  </Form>;
}
function ExpenseForm({ entry, currency, save, path }: { entry?: Entry; currency: string; save: Save; path: string }) {
  return <MoneyForm initial={entry} currency={currency} label={entry ? "Save expense" : "Add expense"} save={(data, money) => save({
    method: entry ? "PATCH" : "POST", path, body: { ...money, category: value(data, "category") },
  })}><label>Category<select name="category" defaultValue={entry?.category}>{options(Object.entries(categories))}</select></label></MoneyForm>;
}
function ActivityForm({ initial, cost, currency, path, save }: { initial?: Trip["days"][number]["activities"][number]; cost?: Entry; currency: string; path: string; save: Save }) {
  return <Form label={initial ? "Save activity" : "Add activity"} reset={!initial} save={(data) => save({
    method: initial ? "PATCH" : "POST", path, body: { title: value(data, "name"), description: value(data, "details"), time: value(data, "time") || null,
      cost: value(data, "cost") === "" ? null : { amount: Number(value(data, "cost")), currency: value(data, "currency") } },
  })}>
    <label>Name<input required name="name" defaultValue={initial?.title} /></label>
    <label>Description<textarea name="details" defaultValue={initial?.description} /></label>
    <label>Time<input name="time" type="time" defaultValue={initial?.time ?? ""} /></label>
    <label>Cost (optional)<input name="cost" type="number" min={0} max="9007199254.740991" step="0.000001" defaultValue={cost?.amount} /></label>
    <label>Cost currency<select name="currency" defaultValue={cost?.currency ?? currency}>{currencies.map((code) => <option key={code}>{code}</option>)}</select></label>
  </Form>;
}
function PhotoForm({ path, save }: { path: string; save: Save }) {
  return <Form label="Upload image" reset save={(data) => {
    const file = data.get("file");
    if (!(file instanceof File) || !["image/jpeg", "image/png"].includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024)
      throw new Error("Choose a JPG or PNG image up to 5 MB.");
    return save({ method: "POST", path, body: data });
  }}><label>Image <small>JPG or PNG, up to 5 MB</small><input name="file" type="file" required accept="image/jpeg,image/png" /></label></Form>;
}
function BookingAttachments({ trip, save }: { trip: Trip; save: Save }) {
  const [flights, setFlights] = useState<FlightBooking[]>([]);
  const [hotels, setHotels] = useState<HotelBooking[]>([]);
  const [selection, setSelection] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const firstFlights = await flightsApi.history(1);
        const flightPages = await Promise.all(Array.from({ length: Math.max(0, firstFlights.pagination.totalPages - 1) }, (_, index) => flightsApi.history(index + 2)));
        const flightRows = [firstFlights, ...flightPages].flatMap(page => [...page.groups.upcoming, ...page.groups.past]).filter(booking => booking.status === "confirmed" || booking.status === "completed");
        const firstHotels = await hotelApi.bookings(1);
        const hotelPages = await Promise.all(Array.from({ length: Math.max(0, firstHotels.pagination.totalPages - 1) }, (_, index) => hotelApi.bookings(index + 2)));
        const hotelRows = [firstHotels, ...hotelPages].flatMap(page => page.items).filter(booking => booking.status === "confirmed" || booking.status === "completed");
        if (active) { setFlights(flightRows); setHotels(hotelRows); setLoaded(true); }
      } catch (cause) { if (active) { setError(errorText(cause)); setLoaded(true); } }
    }
    void load();
    return () => { active = false; };
  }, [trip._id]);
  const attachments = trip.bookings ?? [];
  const attached = new Set(attachments.map(item => `${item.bookingType}:${item.bookingId}`));
  const tripDates = new Set(trip.days.map(day => day.date));
  const flightChoices = flights.filter(item => !attached.has(`flight:${item._id}`) && item.legs.some(leg => leg.flightId && tripDates.has(leg.flightId.departureLocalDate ?? leg.flightId.departureTime.slice(0, 10))));
  const hotelChoices = hotels.filter(item => !attached.has(`hotel:${item._id ?? item.id ?? ""}`) && tripDates.has(item.checkIn.slice(0, 10)));
  async function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const [bookingType, bookingId] = selection.split(":");
    if (!bookingType || !bookingId) return;
    setBusy(true); setError("");
    try {
      const updated = await save({ method: "POST", path: tripPath(trip._id) + "/bookings", body: { bookingType, bookingId } });
      if (updated?.bookings) setSelection("");
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <section className="trip-panel trip-stack"><h2>Confirmed bookings</h2>
    {!attachments.length && <p>No bookings attached to this itinerary.</p>}
    {attachments.map(item => <div className="trip-item" key={`${item.bookingType}:${item.bookingId}`}>
      <p>{item.bookingType === "flight" ? "Flight" : "Hotel"} booking · {item.bookingId} · {item.dayIds.map(dayId => trip.days.find(day => day._id === dayId)?.date ?? "day removed").join(", ")}</p>
      <button type="button" className="trip-danger" disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { await save({ method: "DELETE", path: tripPath(trip._id) + "/bookings/" + item.bookingType + "/" + encodeURIComponent(item.bookingId) }); }
        catch (cause) { setError(errorText(cause)); }
        finally { setBusy(false); }
      }}>Remove attached booking</button>
    </div>)}
    {!loaded ? <p role="status">Loading confirmed bookings…</p> : <>{!flightChoices.length && !hotelChoices.length && <p>No confirmed bookings match the dates in this itinerary.</p>}<form className="trip-form" onSubmit={attach}>
      <label>Confirmed booking<select required value={selection} onChange={event => setSelection(event.target.value)}>
        <option value="">Choose a confirmed booking</option>
        {flightChoices.map(item => <option key={`flight:${item._id}`} value={`flight:${item._id}`}>Flight · {item.bookingReference ?? item._id} · {money(item.totalPrice, item.currency)}</option>)}
        {hotelChoices.map(item => { const hotel = typeof item.hotelId === "string" ? item.hotelId : item.hotelId.name; return <option key={`hotel:${item._id ?? item.id}`} value={`hotel:${item._id ?? item.id}`}>Hotel · {hotel} · {money(item.quotedTotal, item.currency)}</option>; })}
      </select></label>
      <button disabled={busy || !selection}>{busy ? "Saving…" : "Attach booking to matching itinerary day(s)"}</button>
    </form></>}
    {error && <ErrorText error={error} />}
  </section>;
}
const originalTotals = (entries: { amount: string; currency: string }[]) => {
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(entry.currency, (totals.get(entry.currency) ?? 0) + Number(entry.amount));
  return [...totals].map(([currency, amount]) => money(amount, currency)).join(" + ");
};
function PublicControls({ trip, save }: { trip: Trip; save: Save }) {
  const router = useRouter();
  const [reported, setReported] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [favoriteError, setFavoriteError] = useState("");
  useEffect(() => {
    let active = true;
    itineraries.favoriteList().then(result => { if (active) setFavorite(result.results.some(item => item._id === trip._id)); }).catch(() => { if (active) setFavorite(false); });
    return () => { active = false; };
  }, [trip._id]);
  return <section className="trip-panel trip-stack">
    {favoriteError && <p role="alert">{favoriteError}</p>}
    <button disabled={favoriteBusy} onClick={async () => {
      try { await api.currentUser(); }
      catch (error) { if (isAuthenticationError(error)) { router.push(loginHref(href(trip._id, true))); return; } setFavoriteError(errorText(error)); return; }
      setFavoriteBusy(true);
      try { const next = !favorite; await itineraries.setFavorite(trip._id, next); setFavorite(next); setFavoriteError(""); }
      catch (error) { setFavoriteError(errorText(error)); }
      finally { setFavoriteBusy(false); }
    }}>{favoriteBusy ? "Saving…" : favorite ? "♥ Saved itinerary" : "♡ Save itinerary"}</button>
    <button onClick={async () => {
      const clone = await save({ method: "POST", path: tripPath(trip._id) + "/clone" });
      if (clone) router.push(href(clone._id));
    }}>Clone as private itinerary</button>
    {reported ? <p role="status">Report submitted.</p> : <details><summary>Report itinerary</summary>
      <Form label="Submit report" save={async (data) => {
        try {
          await itineraries.report(trip._id, value(data, "reason"), value(data, "description"));
          setReported(true);
        } catch (error) {
          if ((error instanceof ApiRequestError && error.status === 401) || isAuthenticationError(error)) router.push(loginHref(href(trip._id, true)));
          else if (error instanceof ApiRequestError && error.status === 409) setReported(true);
          else throw error;
        }
      }}>
        <label>Reason<select name="reason">{options([["spam", "Spam"], ["harassment", "Harassment"], ["inappropriate_content", "Inappropriate content"], ["fraud", "Fraud"], ["other", "Other"]])}</select></label>
        <label>Details<textarea required minLength={3} maxLength={2000} name="description" /></label>
      </Form>
    </details>}
  </section>;
}
export function TripDetail({ id, pub = false }: { id: string; pub?: boolean }) {
  const router = useRouter();
  const [trip, setTrip] = useState<Trip>();
  const [loadError, setLoadError] = useState<unknown>();
  const [error, setError] = useState<unknown>();
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const [currency, setCurrency] = useState(PLATFORM_CURRENCY);
  const [summary, setSummary] = useState<Summary>();
  const [rateError, setRateError] = useState<unknown>();
  const [pdfBusy, setPdfBusy] = useState(false);
  const path = tripPath(id);

  useEffect(() => {
    let active = true;
    setTrip(undefined);
    setLoadError(undefined);
    async function load() {
      const user = pub ? undefined : await itineraries.traveler();
      const record = await itineraries.get(id, pub);
      if (active) {
        setCurrency(user?.preferredCurrency || countries.find(([code]) => code === record.countryCode)?.[2] || PLATFORM_CURRENCY);
        setTrip(record);
      }
    }
    void load().catch((error) => { if (active) setLoadError(error); });
    return () => { active = false; };
  }, [id, pub, attempt]);

  useEffect(() => {
    let active = true;
    setSummary(undefined);
    setRateError(undefined);
    if (trip && !pub) itineraries.summary(trip, currency).then(
      (summary) => { if (active) setSummary(summary); }, (error) => { if (active) setRateError(error); },
    );
    return () => { active = false; };
  }, [trip, currency, pub]);

  const save: Save = async (action) => {
    if (busy) return;
    setError(undefined);
    setFeedback("");
    setBusy(true);
    try {
      const updated = await itineraries.mutate(action);
      if (action.method === "DELETE" && action.path === path) router.push("/itineraries");
      else if (!pub) setTrip(updated);
      setFeedback(action.method === "DELETE" ? "Deleted." : "Changes saved.");
      return updated;
    } catch (error) {
      if (pub && ((error instanceof ApiRequestError && error.status === 401) || isAuthenticationError(error))) router.push(loginHref(href(id, true)));
      else setError(error);
    } finally { setBusy(false); }
  };
  async function downloadPdf() {
    setError(undefined);
    if (demoMode) { window.print(); return; }
    setPdfBusy(true);
    try {
      const blob = await itineraries.pdf(id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `itinerary-${id}.pdf`;
      document.body.append(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) { setError(cause); }
    finally { setPdfBusy(false); }
  }
  if (loadError) return <><PrivateResourceFeedback error={loadError} resource="itinerary" returnTo={href(id, pub)} /><button onClick={() => retry(attempt + 1)}>Try again</button></>;
  if (!trip) return <p role="status">Loading itinerary…</p>;

  const dayOptions = trip.days.map((day): [string, string] => [day._id, "Day " + day.order + " · " + cityName(day.cityId)]);
  const transportForm = (entry?: Trip["transportCosts"][number]) =>
    <MoneyForm initial={entry} currency={currency} label={entry ? "Save transport" : "Add transport"} save={(data, money) => save({
      method: entry ? "PATCH" : "POST", path: entry ? "/transport-costs/" + entry._id : path + "/transport-costs",
      body: { ...money, mode: value(data, "mode"), fromDayId: value(data, "from"), toDayId: value(data, "to") },
    })}>
      <label>From<select required name="from" defaultValue={entry?.fromDayId ?? ""}><option value="">Choose departure day</option>{options(dayOptions)}</select></label>
      <label>To<select required name="to" defaultValue={entry?.toDayId ?? ""}><option value="">Choose arrival day</option>{options(dayOptions)}</select></label>
      <label>Mode<select name="mode" defaultValue={entry?.mode ?? ""} required><option value="">Choose a mode</option>{options([["Train", "Train"], ["Bus", "Bus"], ["Car", "Car"], ["Flight", "Flight"], ["Ferry", "Ferry"], ["Other", "Other"]])}</select></label>
    </MoneyForm>;
  return <>
    <header><h1>{trip.title}</h1><p>{codes(trip).map(countryName).join(", ")} · {trip.startDate} · {trip.visibility === "public" ? "Public" : "Private"}</p>
      {!pub && <div className="trip-actions"><button type="button" onClick={() => void downloadPdf()} disabled={pdfBusy}>{pdfBusy ? "Preparing PDF…" : demoMode ? "Print / Save as PDF" : "Download itinerary PDF"}</button></div>}
      {pub && <p>Author {trip.authorName || trip.ownerId}</p>}
      {trip.clonedFrom && <p>Cloned from <Link href={href(trip.clonedFrom, true)}>the original itinerary</Link>{trip.originalAuthorName ? " by " + trip.originalAuthorName : trip.originalAuthorId ? " by " + trip.originalAuthorId : ""}</p>}
    </header>
    <div aria-live="polite">{busy && <p>Saving changes…</p>}{feedback && <p>{feedback}</p>}<ErrorText error={error} />
      {error instanceof ApiRequestError && error.status === 401 && <Link href={loginHref(href(id))}>Sign in again</Link>}
    </div>
    <fieldset className="trip-editor trip-stack" disabled={busy}>
    {pub ? <PublicControls trip={trip} save={save} /> : <details className="trip-panel"><summary>Edit itinerary settings</summary>
      <TripFields trip={trip} save={(body) => save({ method: "PATCH", path, body })} />
      <div className="trip-actions">{trip.visibility === "public" && <Link href={href(id, true)}>Open public page</Link>}<Remove name="itinerary" path={path} save={save} /></div>
    </details>}
    <section className="trip-panel"><h2>Budget overview</h2>
      {summary ? <><strong className="trip-total">{money(summary.total, summary.currency)}</strong>
        <p>{summary.exchangeRate ? "Exchange rate from " + summary.exchangeRate.rateDate.slice(0, 10) : "No conversion needed."}</p>
      </> : <><ErrorText error={rateError} />{!pub && !rateError && <p role="status">Calculating budget…</p>}</>}
      <dl className="trip-totals">{Object.entries(categories).map(([code, label]) => <div key={code}>
        <dt>{label}</dt><dd>{summary ? money(summary.categories[code as Category] ?? 0, summary.currency)
          : originalTotals(trip.days.flatMap((day) => day.budgets).filter((entry) => entry.category === code)) || "—"}</dd>
      </div>)}<div><dt>Intercity transport</dt><dd>{summary ? money(summary.transportTotal, summary.currency) : originalTotals(trip.transportCosts) || "—"}</dd></div></dl>
    </section>
    {!pub && <BookingAttachments trip={trip} save={save} />}
    {!trip.days.length && <p>No days have been added.</p>}
    {trip.cityGroups.map((group) => {
      const days = trip.days.filter((day) => group.dayIds.includes(day._id));
      const subtotal = summary ? money(summary.days.filter((day) => group.dayIds.includes(day.dayId)).reduce((sum, day) => sum + Number(day.total), 0), summary.currency)
        : originalTotals(days.flatMap((day) => day.budgets));
      return <section className="trip-panel trip-stack" key={group.dayIds[0]}>
        <div><h2>{cityName(group.cityId)}</h2><p>{days.length} {days.length === 1 ? "day" : "days"}{subtotal && " · " + subtotal}</p></div>
        {!pub && <HotelSearch key={group.cityId + group.checkIn + group.checkOut} tripId={id} group={group} />}
        {days.map((day) => {
          const dayPath = path + "/days/" + day._id;
          const convertedDay = summary?.days.find((record) => record.dayId === day._id);
          function move(offset: number) {
            const ids = trip!.days.map((day) => day._id);
            const index = ids.indexOf(day._id);
            [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
            void save({ method: "PATCH", path: path + "/days/reorder", body: { dayIds: ids } });
          }
          return <article key={day._id} className="trip-day trip-stack">
            <h3>Day {day.order} · {day.date}</h3>{day.notes && <p>{day.notes}</p>}
            <p>Day budget {convertedDay && summary ? money(convertedDay.total, summary.currency) : originalTotals(day.budgets) || "—"}</p>
            {!pub && <details><summary>Edit or reorder day</summary>
              <DayForm initial={day} path={dayPath} save={save} />
              <div className="trip-actions"><button disabled={day.order === 1} onClick={() => move(-1)}>Move earlier</button>
                <button disabled={day.order === trip.days.length} onClick={() => move(1)}>Move later</button><Remove name="day" path={dayPath} save={save} /></div>
            </details>}
            <h4>Activities</h4>{!day.activities.length && <p>No activities planned.</p>}
            {day.activities.map((activity) => {
              const activityPath = "/activities/" + activity._id;
              const cost = day.budgets.find((entry) => entry.activityId === activity._id);
              return <div className="trip-item" key={activity._id}>
                <strong>{activity.title}</strong>{activity.time && <span> · {activity.time}</span>}{activity.description && <p>{activity.description}</p>}{cost && <p>Cost {money(cost.amount, cost.currency)}</p>}
                <div className="trip-photos">{activity.images.map((image) => <div key={image._id}>
                  <Image src={image.imageUrl} width={1280} height={960} unoptimized alt={activity.title} loading="lazy" />
                  {!pub && <Remove name="image" path={activityPath + "/images/" + image._id} save={save} />}
                </div>)}</div>
                {!pub && <details><summary>Edit activity, photos or expenses</summary>
                  <ActivityForm initial={activity} cost={cost} currency={currency} path={activityPath} save={save} />
                  {activity.images.length < 5 ? <PhotoForm path={activityPath + "/images"} save={save} /> : <p>Five-image limit reached.</p>}
                  <Remove name="activity" path={activityPath} save={save} />
                </details>}
              </div>;
            })}
            {!pub && <details><summary>Add activity</summary><ActivityForm currency={currency} path={dayPath + "/activities"} save={save} /></details>}
            <h4>Daily expenses</h4>{!day.budgets.length && <p>No expenses yet.</p>}
            {day.budgets.map((entry) => {
              const converted = convertedDay?.entries.find((record) => record._id === entry._id);
              return <div key={entry._id} className="trip-item">
                <p>{categories[entry.category]} · {entry.description} · {money(entry.amount, entry.currency)}
                  {converted && summary && entry.currency !== summary.currency ? " · " + money(converted.convertedAmount, summary.currency) : ""}</p>
                {!pub && !entry.activityId && <details><summary>Edit expense</summary>
                  <ExpenseForm entry={entry} currency={currency} path={"/budgets/" + entry._id} save={save} />
                  <Remove name="expense" path={"/budgets/" + entry._id} save={save} />
                </details>}
              </div>;
            })}
            {!pub && <details><summary>Add expense</summary><ExpenseForm currency={currency} path={dayPath + "/budgets"} save={save} /></details>}
          </article>;
        })}
      </section>;
    })}
    {!pub && (trip.days.length < 60 ? <details className="trip-panel"><summary>Add a day</summary><DayForm path={path + "/days"} save={save} /></details> : <p>The 60-day limit has been reached.</p>)}
    <section className="trip-panel trip-stack"><h2>Intercity transport</h2>
      {!trip.transportCosts.length && <p>No transport expenses yet.</p>}
      {trip.transportCosts.map((entry) => {
        const converted = summary?.transport.find((record) => record._id === entry._id);
        const label = (id: string) => dayOptions.find(([dayId]) => dayId === id)?.[1];
        return <div key={entry._id} className="trip-item">
          <p>{label(entry.fromDayId)} → {label(entry.toDayId)}</p><p>{entry.mode && entry.mode + " · "}{entry.description} · {money(entry.amount, entry.currency)}
          {converted && summary && entry.currency !== summary.currency ? " · " + money(converted.convertedAmount, summary.currency) : ""}</p>
          {!pub && <details><summary>Edit transport cost</summary>{transportForm(entry)}<Remove name="transport cost" path={"/transport-costs/" + entry._id} save={save} /></details>}
        </div>;
      })}
      {!pub && new Set(trip.days.map((day) => day.cityId)).size > 1 && <details><summary>Add transport cost</summary>{transportForm()}</details>}
    </section>
    {!pub && trip.days.length > 0 && <FlightSearch trip={trip} />}
    </fieldset>
  </>;
}
