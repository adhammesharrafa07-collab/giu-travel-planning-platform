import type { Metadata } from 'next';
import Link from 'next/link';
import './flights.css';

export const metadata: Metadata = {
  title: { default: 'Find flights | GIU Travel', template: '%s | GIU Travel' },
  description: 'Compare scheduled flights and manage your GIU Travel flight bookings.',
};

export default function FlightsLayout({ children }: { children: React.ReactNode }) {
  return <div className="flight-area">
    <header className="flight-header">
      <Link href="/flights" className="flight-brand">GIU Travel</Link>
      <nav aria-label="Flight navigation">
        <Link href="/flights">Flight search</Link>
        <Link href="/flights/bookings">My flights</Link>
        <Link href="/itineraries/explore">Itineraries</Link>
        <Link href="/account">Account</Link><Link href="/login">Sign in</Link>
      </nav>
    </header>
    <main className="flight-main">{children}</main>
  </div>;
}
