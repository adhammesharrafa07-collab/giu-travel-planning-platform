// Mirrors the checked-in backend Countries.csv and Cities.csv seed records.
export const countries = [
  ["EG", "Egypt", "EGP"], ["AE", "United Arab Emirates", "AED"], ["GB", "United Kingdom", "GBP"],
  ["US", "United States", "USD"], ["FR", "France", "EUR"], ["DE", "Germany", "EUR"],
  ["JP", "Japan", "JPY"], ["SA", "Saudi Arabia", "SAR"],
] as const;
export const cities = [
  ["cairo", "Cairo", "EG"], ["dubai", "Dubai", "AE"], ["london", "London", "GB"],
  ["new_york", "New York", "US"], ["paris", "Paris", "FR"], ["tokyo", "Tokyo", "JP"],
  ["riyadh", "Riyadh", "SA"], ["frankfurt", "Frankfurt", "DE"], ["luxor", "Luxor", "EG"],
] as const;
export const currencies = [...new Set(countries.map((country) => country[2]))];
export const cityName = (id: string) => cities.find(([code]) => code === id)?.[1] ?? id;
export const countryName = (id: string) => countries.find(([code]) => code === id)?.[1] ?? id;

export const categories = { food: "Food", accommodation: "Accommodation", local_transport: "Local transport", activities: "Activities" };
export type Category = keyof typeof categories;
export type Money = { _id: string; description: string; amount: string; currency: string };
export type Entry = Money & { category: Category; activityId?: string | null };
export type Transport = Money & { fromDayId: string; toDayId: string; mode?: string | null };
export type Activity = { _id: string; title: string; description: string; time: string | null; images: { _id: string; imageUrl: string }[] };
export type Day = { _id: string; cityId: string; notes: string; date: string; order: number; activities: Activity[]; budgets: Entry[] };
export type Group = { cityId: string; dayIds: string[]; checkIn: string; checkOut: string };
export type BookingLink = { bookingType: "flight" | "hotel"; bookingId: string; dayIds: string[] };
export type TripInput = { title: string; countryCodes: string[]; startDate: string; visibility: "private" | "public" };
export type Trip = TripInput & {
  _id: string; countryCode: string; ownerId: string; authorName?: string; clonedFrom: string | null;
  originalAuthorId: string | null; originalAuthorName?: string; days: Day[]; transportCosts: Transport[]; bookings?: BookingLink[];
  cityGroups: Group[]; updatedAt: string; dayCount?: number;
};
export type Filters = { q: string; countryCode: string; cityId: string; duration: number; minDays?: number; maxDays?: number };
export type Result = { results: Trip[]; pagination: { page: number; totalPages: number } };
export type Summary = {
  currency: string; exchangeRate: { rateDate: string } | null;
  days: { dayId: string; total: string; entries: (Entry & { convertedAmount: string })[] }[];
  categories: Record<Category, string>; transport: (Transport & { convertedAmount: string })[];
  transportTotal: string; total: string;
};
export const nextDate = (date: string, days = 1) => {
  const result = new Date(date + "T00:00:00Z");
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
};
export const money = (amount: string | number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 6 }).format(Number(amount));
