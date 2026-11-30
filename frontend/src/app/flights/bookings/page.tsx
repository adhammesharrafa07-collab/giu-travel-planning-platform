import { BookingHistory } from '@/features/flights/bookings';
import { Traveler } from '@/features/flights/traveler';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My flights', robots: { index: false } };

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const requested = Number((await searchParams).page);
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  return <Traveler><BookingHistory key={page} page={page} /></Traveler>;
}
