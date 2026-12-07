import type { Metadata } from "next";
import { TripDetail } from "@/features/itineraries/ui";

export const metadata: Metadata = { title: "Edit itinerary | GIU Travel" };
export const dynamic = "force-dynamic";
export default async function EditItineraryPage({ params }: { params: Promise<{ id: string }> }) {
  return <TripDetail id={(await params).id} />;
}
