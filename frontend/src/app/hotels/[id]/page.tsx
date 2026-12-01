import type { Metadata } from 'next';
import HotelExperience from '@/components/member4/hotel-experience';

export const metadata: Metadata = { title: 'Hotel details | GIU Travel', description: 'Review hotel details, room availability, policies, and traveler reviews.' };
export default async function HotelDetailsPage({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <HotelExperience initialHotelId={id} />; }
