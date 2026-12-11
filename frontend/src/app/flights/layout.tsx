import type { Metadata } from 'next';
import Link from 'next/link';
import './flights.css';

export const metadata: Metadata = {
  title: { default: 'Find flights | GIU Travel', template: '%s | GIU Travel' },
  description: 'Compare scheduled flights and manage your GIU Travel flight bookings.',
};

// Brand, account menu and sign-in/out are provided by the shared SiteHeader in the root layout.
export default function FlightsLayout({ children }: { children: React.ReactNode }) {
  return <div className="flight-area">
    <header className="flight-header">
      <nav className="gt-section-nav" aria-label="Flights">
        <Link href="/flights">Search flights</Link>
        <Link href="/flights/bookings">My flights</Link>
      </nav>
    </header>
    <main className="flight-main">{children}</main>
  </div>;
}
