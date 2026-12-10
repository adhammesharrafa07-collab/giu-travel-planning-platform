import Link from "next/link";
import "./itineraries.css";

export default function ItinerariesLayout({ children }: { children: React.ReactNode }) {
  return <div className="trip-area">
    <header className="trip-header"><Link className="trip-brand" href="/">GIU Travel</Link>
      <nav aria-label="Itineraries navigation">
        <Link href="/itineraries">My itineraries</Link><Link href="/itineraries/explore">Explore</Link><Link href="/account/favorites">Saved</Link><Link href="/account">Account</Link>
      </nav>
    </header>
    <main className="trip-main trip-stack">{children}</main>
  </div>;
}
