import type { Metadata } from 'next';
import HotelExperience from '@/components/member4/hotel-experience';

export const metadata: Metadata = { title: 'My hotel reservations | GIU Travel', description: 'View and manage hotel reservations, cancellations, refunds, and stay reviews.' };
export default function ReservationsPage() { return <HotelExperience initialTab="bookings" />; }

export const dynamic = "force-dynamic";
