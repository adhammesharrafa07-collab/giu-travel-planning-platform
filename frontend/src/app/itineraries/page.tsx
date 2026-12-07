import type { Metadata } from "next";
import { TripList } from "@/features/itineraries/ui";

export const metadata: Metadata = { title: "My itineraries | GIU Travel" };
export const dynamic = "force-dynamic";
export default function MyItinerariesPage() { return <TripList />; }
