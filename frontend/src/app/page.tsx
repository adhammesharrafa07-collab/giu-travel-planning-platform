import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'GIU Travel | Plan with purpose',
  description: 'Search flights and hotels, plan itineraries with a live budget, and share travel stories.',
};

const sections = [
  { href: '/flights', icon: '✈', title: 'Flights', text: 'Compare scheduled one-way and round-trip flights in local airport times, then book seats and baggage.', cta: 'Search flights' },
  { href: '/hotels', icon: '⌂', title: 'Hotels', text: 'Find stays by city and dates, check room availability and policies, and reserve several rooms at once.', cta: 'Find a stay' },
  { href: '/itineraries/explore', icon: '◎', title: 'Itineraries', text: 'Plan day by day across cities, track a budget in your own currency, or copy a public trip.', cta: 'Explore itineraries' },
  { href: '/community', icon: '✎', title: 'Community', text: 'Read and share travel stories, tips and photos from other travelers.', cta: 'Read stories' },
];

export default function Home() {
  return <main className="gt-home">
    <section className="gt-home-hero">
      <span className="gt-kicker">PLAN WITH PURPOSE</span>
      <h1>Everything for your next trip, in one place.</h1>
      <p>Book flights and hotels with secure Stripe payments, build an itinerary with a live budget, and learn from the travel community.</p>
    </section>
    <div className="gt-home-grid">
      {sections.map((s) => <Link key={s.href} href={s.href} className="gt-home-card"><span aria-hidden="true">{s.icon}</span><b>{s.title}</b><p>{s.text}</p><em>{s.cta} →</em></Link>)}
    </div>
  </main>;
}
