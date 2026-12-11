"use client";

import Link from "next/link";
import { useState } from "react";
import { countryName } from "@/features/itineraries/model";
import type { PublicItinerarySummary } from "@/features/community/server";

const PAGE_SIZE = 10;

export function AuthorItineraries({ itineraries }: { itineraries: PublicItinerarySummary[] }) {
  const [page, setPage] = useState(1);
  const pages = Math.ceil(itineraries.length / PAGE_SIZE);
  const visible = itineraries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return <section className="feed-section" aria-labelledby="author-itineraries-title">
    <div className="section-heading"><div><p className="eyebrow">Travel plans</p><h2 id="author-itineraries-title">Public itineraries</h2></div></div>
    {!itineraries.length ? <div className="empty-state"><span className="empty-icon">✳</span><h3>No public itineraries yet</h3><p>Shared trip plans from this traveler will appear here.</p></div> : <>
      <div className="post-grid">{visible.map((trip) => {
        const countries = trip.countryCodes?.length ? trip.countryCodes : trip.countryCode ? [trip.countryCode] : [];
        const dayCount = trip.dayCount ?? trip.days?.length ?? 0;
        return <article className="post-card" key={trip._id}><div className="card-content">
          <p className="eyebrow">{countries.map(countryName).join(" · ") || "Travel plan"}</p>
          <h3><Link href={`/itineraries/explore/${encodeURIComponent(trip._id)}`}>{trip.title}</Link></h3>
          <p className="card-excerpt">Starts {new Date(`${trip.startDate}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC",  year: "numeric", month: "long", day: "numeric" })}{dayCount ? ` · ${dayCount} ${dayCount === 1 ? "day" : "days"}` : ""}</p>
          <Link className="button button-light" href={`/itineraries/explore/${encodeURIComponent(trip._id)}`}>View itinerary →</Link>
        </div></article>;
      })}</div>
      {pages > 1 && <nav className="pagination" aria-label="Public itinerary pages"><button className="button button-light" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>← Previous</button><span>Page {page} of {pages}</span><button className="button button-light" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>Next →</button></nav>}
    </>}
  </section>;
}
