import type { Metadata } from "next";
import { TripList } from "@/features/itineraries/ui";

export const metadata: Metadata = { title: "Explore itineraries | GIU Travel", description: "Find public travel plans by city, country, and number of days." };
export const dynamic = "force-dynamic";
export default function ExploreItinerariesPage() { return <TripList pub />; }
