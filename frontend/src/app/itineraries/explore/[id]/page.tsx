import type { Metadata } from "next";
import { TripDetail } from "@/features/itineraries/ui";

export const metadata: Metadata = { title: "Public itinerary | GIU Travel", description: "View a shared travel itinerary, activities, and budget." };
export default async function PublicItineraryPage({ params }: { params: Promise<{ id: string }> }) {
  return <TripDetail id={(await params).id} pub />;
}
