import { BookingScreen } from '@/features/flights/bookings';
import { Traveler } from '@/features/flights/traveler';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Flight booking', robots: { index: false } };

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Traveler><BookingScreen key={id} id={id} /></Traveler>;
}
