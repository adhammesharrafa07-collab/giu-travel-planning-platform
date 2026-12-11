import type { Metadata } from 'next';
import HotelExperience from '@/components/member4/hotel-experience';

export const metadata: Metadata = { title: 'Find hotels | GIU Travel', description: 'Search hotels, compare rooms and reserve your next stay.' };
export default function HotelsPage() { return <HotelExperience />; }

export const dynamic = "force-dynamic";
