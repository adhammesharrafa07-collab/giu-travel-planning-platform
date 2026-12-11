import Link from "next/link";
import "./itineraries.css";

export default function ItinerariesLayout({ children }: { children: React.ReactNode }) {
  return <div className="trip-area">
    <header className="trip-header">
      <nav className="gt-section-nav" aria-label="Itineraries">
        <Link href="/itineraries/explore">Explore public itineraries</Link><Link href="/itineraries">My itineraries</Link><Link href="/account/favorites">Saved</Link>
      </nav>
    </header>
    <main className="trip-main trip-stack">{children}</main>
  </div>;
}
