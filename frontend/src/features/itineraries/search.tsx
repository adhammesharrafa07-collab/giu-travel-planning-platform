"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { demoMode } from "@/lib/api";
import { hotelApi } from "@/lib/hotels";
import { flightsApi } from "@/features/flights/api";
import type { Airport } from "@/features/flights/model";
import { itineraries, query } from "./api";
import { cityName, type Group, type Trip } from "./model";

export function HotelSearch({ tripId, group }: { tripId: string; group: Group }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof itineraries.hotels>>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [criteria, setCriteria] = useState({ guests: 1, rooms: 1 });
  useEffect(() => { setResult(undefined); setError(""); }, [group.checkIn, group.checkOut, group.cityId]);
  async function search(guests: number, rooms: number, page = 1) {
    setBusy(true);
    setError("");
    setResult(undefined);
    setCriteria({ guests, rooms });
    try {
      setResult(demoMode ? await hotelApi.search({ destination: group.cityId, checkIn: group.checkIn, checkOut: group.checkOut, guests, rooms, page, limit: 10 })
        : await itineraries.hotels(tripId, group, guests, rooms, page));
    } catch (error) { setError(error instanceof Error ? error.message : "Could not search for hotels."); }
    finally { setBusy(false); }
  }
  const hotels = result?.results ?? result?.items ?? [];
  return <details><summary>Find hotels in {cityName(group.cityId)}</summary>
    <p>Check-in {group.checkIn} · Check-out {group.checkOut}</p>
    <form className="trip-form" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void search(Number(data.get("guests")), Number(data.get("rooms")));
    }}>
      <div className="trip-fields">
        <label>Guests<input type="number" name="guests" min={1} max={20} defaultValue={1} required /></label>
        <label>Rooms<input type="number" name="rooms" min={1} max={10} defaultValue={1} required /></label>
      </div><div><button disabled={busy}>{busy ? "Searching…" : "Search hotels"}</button></div>
    </form>
    {error && <p className="trip-error" role="alert">{error}</p>}
    {result && <div aria-live="polite">
      {!hotels.length && <p>No hotels match this stay.</p>}
      <ul>{hotels.map((hotel) => {
        const id = hotel.id ?? hotel._id;
        const params = query({ checkIn: group.checkIn, checkOut: group.checkOut, ...criteria });
        return id ? <li key={id}><Link href={"/hotels/" + id + "?" + params}>{hotel.name}</Link></li> : null;
      })}</ul>
      {result.pagination.totalPages > 1 && <nav className="trip-actions" aria-label="Hotel pages">
        <button disabled={result.pagination.page <= 1} onClick={() => void search(criteria.guests, criteria.rooms, result.pagination.page - 1)}>Previous</button>
        <span>Page {result.pagination.page} of {result.pagination.totalPages}</span>
        <button disabled={result.pagination.page >= result.pagination.totalPages} onClick={() => void search(criteria.guests, criteria.rooms, result.pagination.page + 1)}>Next</button>
      </nav>}
    </div>}
  </details>;
}

const normalize = (city: string) => city.toLowerCase().replace(/[^a-z0-9]/g, "");
export function FlightSearch({ trip }: { trip: Trip }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [airports, setAirports] = useState<Airport[]>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [round, setRound] = useState(false);
  const [destination, setDestination] = useState("");
  const firstCity = trip.days[0].cityId;
  const lastDay = trip.days.at(-1)!;
  useEffect(() => {
    if (!open || airports) return;
    let active = true;
    setError("");
    flightsApi.airports().then(
      (rows) => { if (active) setAirports(rows); },
      (error) => { if (active) setError(error instanceof Error ? error.message : "Could not load airports."); },
    );
    return () => { active = false; };
  }, [open, airports, attempt]);
  const destinations = airports?.filter((airport) => normalize(airport.city) === normalize(firstCity) ||
    normalize(airport.city) === normalize(cityName(firstCity))) ?? [];
  const selected = destinations.find((airport) => airport._id === destination)?._id ?? destinations[0]?._id ?? "";
  const label = (airport: Airport) => airport.code + " · " + airport.name;
  return <details className="trip-panel" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Find flights to {cityName(firstCity)}</summary>
    {error && <p role="alert" className="trip-error">{error} <button onClick={() => retry(attempt + 1)}>Try again</button></p>}
    {open && !airports && !error && <p role="status">Loading airports…</p>}
    {airports && (!destinations.length ? <p>No seeded airport serves this itinerary’s first city.</p> :
      <form key={trip.startDate + lastDay.date + firstCity} className="trip-form" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const originAirportId = String(data.get("origin"));
        const departureDate = String(data.get("departure"));
        const returnDate = round ? String(data.get("return")) : "";
        if (returnDate && returnDate < departureDate) {
          event.currentTarget.querySelector<HTMLInputElement>('[name="return"]')?.focus();
          setError("Choose a return date on or after departure.");
          return;
        }
        router.push("/flights?" + query({ originAirportId, destinationAirportId: selected, departureDate, returnDate, adults: 1, children: 0, infants: 0 }));
      }}>
        <div className="trip-fields">
          <label>Origin airport<select name="origin" required><option value="">Choose origin</option>
            {airports.filter((airport) => airport._id !== selected).map((airport) => <option key={airport._id} value={airport._id}>{label(airport)}</option>)}
          </select></label>
          <label>Destination airport<select value={selected} onChange={(event) => setDestination(event.target.value)}>
            {destinations.map((airport) => <option key={airport._id} value={airport._id}>{label(airport)}</option>)}
          </select></label>
          <label>Trip type<select value={round ? "round" : "one"} onChange={(event) => setRound(event.target.value === "round")}><option value="one">One-way</option><option value="round">Round-trip</option></select></label>
          <label>Outbound date<input name="departure" type="date" required defaultValue={trip.startDate} /></label>
          {round && <label>Return date<input name="return" type="date" required defaultValue={lastDay.date} /></label>}
        </div><div><button>Search flights</button></div>
      </form>)}
  </details>;
}
