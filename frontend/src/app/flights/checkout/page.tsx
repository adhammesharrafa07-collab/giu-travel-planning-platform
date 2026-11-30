import Link from 'next/link';
import { CheckoutScreen } from '@/features/flights/checkout';
import { cabinClasses, checkoutPath, validParty, type CabinClass, type Selection } from '@/features/flights/model';
import { Traveler } from '@/features/flights/traveler';
import { safeReturnTo } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Passenger details', robots: { index: false } };

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const party = { adults: Number(query.adults), children: Number(query.children), infants: Number(query.infants) };
  const rawLegs = typeof query.leg === 'string' ? [query.leg] : query.leg ?? [];
  const selections: Selection[] = rawLegs.flatMap((leg) => {
    const [flightId, cabinClass, extra] = leg.split(':');
    return !extra && /^[a-z0-9-]+$/i.test(flightId) && cabinClasses.includes(cabinClass as CabinClass)
      ? [{ flightId, cabinClass: cabinClass as CabinClass }] : [];
  });
  const back = (typeof query.back === 'string' && safeReturnTo(query.back)) || '/flights';
  if (!validParty(party) || !selections.length || selections.length > 2 || selections.length !== rawLegs.length ||
    new Set(selections.map((leg) => leg.flightId)).size !== selections.length) {
    return <section className="flight-card flight-stack"><h1>Select flights to continue</h1><Link href={back}>Return to flight search</Link></section>;
  }
  return <Traveler returnTo={checkoutPath(selections, party, back)} redirectGuest><CheckoutScreen party={party} selections={selections} back={back} /></Traveler>;
}
