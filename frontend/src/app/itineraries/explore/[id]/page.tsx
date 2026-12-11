import type { Metadata } from "next";
import { TripDetail } from "@/features/itineraries/ui";

// Only the shell is static. TripDetail asks the API for current visibility on mount.
export function generateStaticParams() { return []; }
export const revalidate = 60;
export const metadata: Metadata = { title: "Public itinerary | GIU Travel", description: "View a shared travel itinerary, activities, and budget." };
export default async function PublicItineraryPage({ params }: { params: Promise<{ id: string }> }) {
  return <TripDetail id={(await params).id} pub />;
}
