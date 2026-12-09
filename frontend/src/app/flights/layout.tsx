import type { Metadata } from 'next';
import Link from 'next/link';
import { FlightNavigation } from './flight-navigation';
import './flights.css';

export const metadata: Metadata = {
  title: { default: 'Find flights | GIU Travel', template: '%s | GIU Travel' },
  description: 'Compare scheduled flights and manage your GIU Travel flight bookings.',
};

export default function FlightsLayout({ children }: { children: React.ReactNode }) {
  return <div className="flight-area">
    <header className="flight-header">
      <Link href="/flights" className="flight-brand">GIU Travel</Link>
      <FlightNavigation />
    </header>
    <main className="flight-main">{children}</main>
  </div>;
}
