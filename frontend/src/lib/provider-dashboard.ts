import { demoMode } from "@/lib/api";
import { fetchWithSession } from "@/lib/session-fetch";

export type ProviderAirline = {
  id: string;
  name: string;
  code: string;
  logo?: string;
  baggagePolicy?: Record<string, unknown>;
  cancellationPolicy?: Record<string, unknown>;
};
export type ProviderHotel = {
  id: string;
  name: string;
  description: string;
  cityId: string;
  address: string;
  starRating: number;
  checkInTime: string;
  checkOutTime: string;
  amenities: string[];
  images: { _id?: string; imageUrl: string }[];
  policies?: Record<string, unknown>;
};
export type Airport = {
  id?: string;
  _id?: string;
  name: string;
  iataCode?: string;
  code?: string;
  city: string;
  country: string;
  timeZone: string;
};
export type Flight = {
  id: string;
  _id?: string;
  flightNumber: string;
  airlineId: string | { _id?: string };
  originAirportId: Airport | string;
  destinationAirportId: Airport | string;
  departureTime: string;
  arrivalTime: string;
  localDepartureTime?: string;
  localArrivalTime?: string;
  status: string;
  cabins: {
    _id?: string;
    class: string;
    capacity: number;
    availableSeats: number;
    heldSeats: number;
    price: number;
    freeBaggageCount: number;
    maxWeightKgPerBag: number;
  }[];
};
export type HotelRoom = {
  bookableRanges?: { start: string; end: string }[];
  id?: string;
  _id?: string;
  roomName: string;
  roomType: string;
  capacity: number;
  beds: number;
  pricePerNight: number;
  isActive?: boolean;
  amenities?: string[];
};
export type HotelLocationOption = {
  cityId: string;
  name: string;
  countryCode: string;
  countryName: string;
};
export type HotelReservation = {
  _id?: string;
  id?: string;
  bookingReference?: string;
  status: string;
  checkIn: string;
  checkOut: string;
  guests?: number;
  totalPrice?: number;
  quotedTotal?: number;
  rooms?: {
    roomId?: string;
    roomName?: string;
    roomType?: string;
    pricePerNight?: number;
  }[];
  user?: { name?: string; email?: string };
  userId?: { name?: string; email?: string } | string;
};
export type CalendarSlot = {
  roomId: string;
  roomName: string;
  date: string;
  status: "available" | "booked" | "blocked" | "inactive";
  bookingReference?: string;
};
export type HotelReview = {
  id?: string;
  _id?: string;
  authorName?: string;
  author?: { name?: string };
  rating: number;
  comment: string;
  createdAt: string;
  moderatorReply?: { text: string; repliedAt?: string } | null;
};

const base = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001/api"
).replace(/\/$/, "");
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetchWithSession(base, path, {
      ...init,
      credentials: "include",
      headers: {
        ...(init.body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        ...init.headers,
      },
    });
  } catch {
    throw new Error(
      `Cannot reach the API at ${base}. Check your connection and try again.`,
    );
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.message;
    throw Object.assign(
      new Error(
        Array.isArray(message)
          ? message.join(" · ")
          : message || `Request failed (${response.status}).`,
      ),
      { status: response.status },
    );
  }
  return payload as T;
}
const items = <T>(data: unknown): T[] =>
  Array.isArray(data)
    ? (data as T[])
    : ((data as { items?: T[]; data?: T[] } | null)?.items ??
      (data as { data?: T[] } | null)?.data ??
      []);
// The dashboard paginates locally after joining records with inventory.
async function providerRows<T>(path: string) {
  const rows: T[] = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 1; ; page++) {
    const result = await request<{ pagination?: { totalPages: number } }>(
      path + separator + "page=" + page + "&limit=10",
    );
    const batch = items<T>(result);
    rows.push(...batch);
    if (!batch.length || page >= (result.pagination?.totalPages ?? 1)) return rows;
  }
}

const demoAirline: ProviderAirline = {
  id: "demo-airline",
  name: "Nile Air",
  code: "NP",
  logo: "",
  baggagePolicy: {
    carryOnAllowanceKg: 8,
    checkedBaggageAllowanceKg: 23,
    extraBaggagePricePerKg: 4,
    extraBagPrice: 30,
    maxExtraBagsPerPassenger: 2,
  },
  cancellationPolicy: {
    rules: [
      { hoursBeforeDeparture: 48, refundPercentage: 80 },
      { hoursBeforeDeparture: 24, refundPercentage: 50 },
    ],
    refundPercentageAfterDeparture: 0,
  },
};
const demoHotel: ProviderHotel = {
  id: "demo-hotel",
  name: "The Garden Cairo",
  description: "A calm city stay close to Cairo’s historic center.",
  cityId: "cairo",
  address: "12 Garden Street, Cairo",
  starRating: 4,
  checkInTime: "14:00",
  checkOutTime: "11:00",
  amenities: ["Wi-Fi", "Breakfast", "Pool"],
  images: [],
  policies: {
    cancellationPolicy: "Free cancellation up to 48 hours before check-in.",
    cancellationRules: [
      { hoursBeforeCheckIn: 48, refundPercentage: 100 },
      { hoursBeforeCheckIn: 24, refundPercentage: 50 },
    ],
    smokingAllowed: false,
    petsAllowed: false,
    otherRules: [],
  },
};
const demoAirports: Airport[] = [
  {
    id: "demo-cai",
    name: "Cairo International Airport",
    iataCode: "CAI",
    city: "Cairo",
    country: "Egypt",
    timeZone: "Africa/Cairo",
  },
  {
    id: "demo-hbe",
    name: "Borg El Arab Airport",
    iataCode: "HBE",
    city: "Alexandria",
    country: "Egypt",
    timeZone: "Africa/Cairo",
  },
  {
    id: "demo-hrg",
    name: "Hurghada International Airport",
    iataCode: "HRG",
    city: "Hurghada",
    country: "Egypt",
    timeZone: "Africa/Cairo",
  },
];
let demoFlights: Flight[] = [
  {
    id: "demo-flight-1",
    flightNumber: "NP204",
    airlineId: "demo-airline",
    originAirportId: demoAirports[0],
    destinationAirportId: demoAirports[2],
    departureTime: "2027-01-18T07:00:00+02:00",
    arrivalTime: "2027-01-18T08:10:00+02:00",
    status: "scheduled",
    cabins: [
      {
        class: "economy",
        capacity: 120,
        availableSeats: 116,
        heldSeats: 2,
        price: 95,
        freeBaggageCount: 1,
        maxWeightKgPerBag: 23,
      },
    ],
  },
];
let demoRooms: HotelRoom[] = [
  {
    _id: "room-1",
    roomName: "101",
    roomType: "Deluxe Double",
    beds: 1,
    capacity: 2,
    pricePerNight: 120,
    isActive: true,
    amenities: ["Wi-Fi"],
  },
  {
    _id: "room-2",
    roomName: "201",
    roomType: "Family Suite",
    beds: 2,
    capacity: 4,
    pricePerNight: 210,
    isActive: true,
    amenities: ["Wi-Fi", "Balcony"],
  },
];
const demoHotelLocations: HotelLocationOption[] = [
  { cityId: "cairo", name: "Cairo", countryCode: "EG", countryName: "Egypt" },
  {
    cityId: "alexandria",
    name: "Alexandria",
    countryCode: "EG",
    countryName: "Egypt",
  },
  {
    cityId: "hurghada",
    name: "Hurghada",
    countryCode: "EG",
    countryName: "Egypt",
  },
];
const demoReservations: HotelReservation[] = [
  {
    _id: "demo-res-1",
    bookingReference: "GIU-H7K2P9",
    status: "confirmed",
    checkIn: "2027-01-20",
    checkOut: "2027-01-23",
    guests: 2,
    totalPrice: 360,
    rooms: [{ roomName: "101", roomType: "Deluxe Double" }],
    user: { name: "Mariam Hassan", email: "mariam@example.com" },
  },
];

export const providerDashboardApi = {
  hotelReviews: async (hotelId: string, page = 1) =>
    demoMode
      ? { data: [] as HotelReview[], pagination: { page, limit: 10, total: 0, pages: 0 } }
      : request<{ data: HotelReview[]; pagination: { page: number; pages: number } }>(`/hotels/${hotelId}/reviews?page=${page}&limit=10`),
  replyToHotelReview: (reviewId: string, text: string) =>
    demoMode
      ? Promise.resolve({ moderatorReply: { text, repliedAt: new Date().toISOString() } })
      : request<HotelReview>(`/reviews/${reviewId}/reply`, { method: "PATCH", body: JSON.stringify({ text }) }),
  airline: async (id: string) =>
    demoMode
      ? { ...demoAirline, id }
      : request<ProviderAirline>(`/airlines/${id}`),
  updateAirline: (id: string, body: Partial<ProviderAirline>) =>
    demoMode
      ? (Object.assign(demoAirline, body), Promise.resolve({ ...demoAirline }))
      : request<ProviderAirline>(`/airlines/${id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
  removeLogo: async (id: string) => {
    if (demoMode) {
      demoAirline.logo = "";
      return { ...demoAirline };
    }
    return request<ProviderAirline>('/airlines/' + id + '/logo', { method: 'DELETE' });
  },
  uploadLogo: async (id: string, file: File) => {
    validateImage(file);
    if (demoMode) {
      demoAirline.logo = URL.createObjectURL(file);
      return demoAirline;
    }
    const body = new FormData();
    body.append("file", file);
    return request<ProviderAirline>(`/airlines/${id}/logo`, {
      method: "PUT",
      body,
    });
  },
  baggage: (id: string, body: Record<string, unknown>) =>
    demoMode
      ? ((demoAirline.baggagePolicy = body), Promise.resolve(body))
      : request(`/airlines/${id}/baggage-policy`, {
          method: "PUT",
          body: JSON.stringify(body),
        }),
  airlinePolicy: (id: string, body: Record<string, unknown>) =>
    demoMode
      ? ((demoAirline.cancellationPolicy = body), Promise.resolve(body))
      : request(`/airlines/${id}/cancellation-policy`, {
          method: "PUT",
          body: JSON.stringify(body),
        }),
  airports: async () =>
    demoMode
      ? demoAirports
      : items<Airport>(await request("/airports")).map((a) => ({
          ...a,
          id: a.id ?? a._id,
          iataCode: a.iataCode ?? a.code,
        })),
  flights: async (airlineId: string) =>
    demoMode
      ? demoFlights
      : providerRows<Flight>(`/flights/airline/${airlineId}`),
  createFlight: async (body: Record<string, unknown>) => {
    if (demoMode) {
      const flight = {
        ...body,
        id: `demo-flight-${Date.now()}`,
        status: "scheduled",
      } as unknown as Flight;
      demoFlights = [flight, ...demoFlights];
      return flight;
    }
    return request<Flight>("/flights", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  updateFlight: (id: string, body: Record<string, unknown>) =>
    demoMode
      ? ((demoFlights = demoFlights.map((f) =>
          f.id === id ? { ...f, ...body } : f,
        )),
        Promise.resolve(demoFlights.find((f) => f.id === id)))
      : request<Flight>(`/flights/${id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
  addCabin: (id: string, body: Record<string, unknown>) =>
    demoMode
      ? Promise.resolve(body)
      : request(`/flights/${id}/cabins`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
  updateCabin: (id: string, cabinId: string, body: Record<string, unknown>) =>
    demoMode
      ? Promise.resolve(body)
      : request(`/flights/${id}/cabins/${cabinId}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
  cancelFlight: (id: string) =>
    demoMode
      ? ((demoFlights = demoFlights.map((f) =>
          f.id === id ? { ...f, status: "cancelled" } : f,
        )),
        Promise.resolve({
          message:
            "Flight cancelled. Confirmed passengers are eligible for a full refund.",
        }))
      : request(`/flights/${id}/cancel`, { method: "POST" }),
  passengerBookings: (id: string) =>
    demoMode
      ? Promise.resolve([
          {
            _id: "passenger-1",
            bookingReference: "GIU-F8K29D",
            status: "confirmed",
            passengerName: "Mariam Hassan",
            cabinClass: "economy",
          },
          {
            _id: "passenger-2",
            bookingReference: "GIU-F6R10A",
            status: "cancelled",
            passengerName: "Omar Saeed",
            cabinClass: "economy",
          },
        ])
      : request<unknown>(`/flights/${id}/bookings`).then((data) =>
          items<Record<string, unknown>>(data).flatMap((booking) => {
            const passengers = Array.isArray(booking.passengers)
              ? (booking.passengers as Record<string, unknown>[])
              : [];
            const leg = Array.isArray(booking.legs)
              ? (booking.legs as Record<string, unknown>[]).find(
                  (row) =>
                    String(
                      typeof row.flightId === "object"
                        ? (row.flightId as { _id?: string })._id
                        : row.flightId,
                    ) === id,
                )
              : undefined;
            return passengers.map((passenger, index) => ({
              _id: `${String(booking._id ?? booking.bookingReference)}-${index}`,
              bookingReference: String(
                booking.bookingReference ?? booking._id ?? "",
              ),
              status: booking.status,
              passengerName:
                `${String(passenger.firstName ?? "")} ${String(passenger.lastName ?? "")}`.trim(),
              cabinClass: String(leg?.cabinClass ?? ""),
              passportNumber: passenger.passportNumber,
            }));
          }),
        ),
  exportPassengers: async (id: string) => {
    if (demoMode)
      return "bookingReference,passengerName,cabin,status\nGIU-F8K29D,Mariam Hassan,economy,confirmed\nGIU-F6R10A,Omar Saeed,economy,cancelled\n";
    const response = await fetchWithSession(base, `/flights/${id}/passengers/export`, {
      credentials: "include",
    });
    if (!response.ok) throw new Error("Could not export passenger list.");
    return response.text();
  },
  hotel: async (id: string) =>
    demoMode ? { ...demoHotel, id } : request<ProviderHotel>(`/hotels/${id}`),
  hotelLocations: async (id: string) =>
    demoMode
      ? demoHotelLocations
      : items<HotelLocationOption>(
          await request(`/hotels/${id}/reference/cities`),
        ),
  updateHotel: (id: string, body: Partial<ProviderHotel>) =>
    demoMode
      ? (Object.assign(demoHotel, body), Promise.resolve({ ...demoHotel }))
      : request<ProviderHotel>(`/hotels/${id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
  uploadHotelImage: async (id: string, file: File) => {
    validateImage(file);
    if (demoMode) {
      demoHotel.images = [
        ...demoHotel.images,
        { _id: `img-${Date.now()}`, imageUrl: URL.createObjectURL(file) },
      ];
      return demoHotel;
    }
    const body = new FormData();
    body.append("file", file);
    return request<ProviderHotel>(`/hotels/${id}/images`, {
      method: "POST",
      body,
    });
  },
  removeHotelImage: (id: string, imageId: string) =>
    demoMode
      ? ((demoHotel.images = demoHotel.images.filter((i) => i._id !== imageId)),
        Promise.resolve(demoHotel))
      : request<ProviderHotel>(`/hotels/${id}/images/${imageId}`, {
          method: "DELETE",
        }),
  rooms: async (id: string) =>
    demoMode
      ? demoRooms
      : providerRows<HotelRoom>(`/hotels/${id}/rooms`),
  createRoom: async (id: string, body: Record<string, unknown>) => {
    if (demoMode) {
      const room = {
        ...body,
        _id: `room-${Date.now()}`,
        isActive: true,
      } as HotelRoom;
      demoRooms.push(room);
      return room;
    }
    return request<HotelRoom>(`/hotels/${id}/rooms`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  updateRoom: (id: string, roomId: string, body: Record<string, unknown>) =>
    demoMode
      ? ((demoRooms = demoRooms.map((r) =>
          r._id === roomId ? { ...r, ...body } : r,
        )),
        Promise.resolve(demoRooms.find((r) => r._id === roomId)))
      : request<HotelRoom>(`/hotels/${id}/rooms/${roomId}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
  deleteRoom: (id: string, roomId: string) =>
    demoMode
      ? ((demoRooms = demoRooms.filter((r) => r._id !== roomId)),
        Promise.resolve({ message: "Room deactivated" }))
      : request(`/hotels/${id}/rooms/${roomId}`, { method: "DELETE" }),
  availability: (id: string, roomId: string, body: Record<string, unknown>) =>
    demoMode
      ? Promise.resolve(body)
      : request(`/hotels/${id}/rooms/${roomId}/availability`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
  calendar: async (id: string, start: string, end: string) =>
    demoMode
      ? demoRooms.flatMap((room) => {
          const days: CalendarSlot[] = [];
          for (
            let d = new Date(`${start}T00:00:00`);
            d <= new Date(`${end}T00:00:00`);
            d.setDate(d.getDate() + 1)
          ) {
            const date = d.toISOString().slice(0, 10);
            days.push({
              roomId: room._id!,
              roomName: room.roomName,
              date,
              status: !room.isActive
                ? "inactive"
                : date === "2027-01-21" && room.roomName === "101"
                  ? "booked"
                  : "available",
              bookingReference:
                date === "2027-01-21" && room.roomName === "101"
                  ? "GIU-H7K2P9"
                  : undefined,
            });
          }
          return days;
        })
      : providerRows<CalendarSlot>(`/hotels/${id}/rooms/calendar?startDate=${start}&endDate=${end}`),
  hotelPolicy: (id: string, body: Record<string, unknown>) =>
    demoMode
      ? ((demoHotel.policies = body), Promise.resolve(body))
      : request(`/hotels/${id}/policies`, {
          method: "PUT",
          body: JSON.stringify(body),
        }),
  reservations: async (id: string) =>
    demoMode
      ? demoReservations
      : providerRows<HotelReservation>(`/hotels/${id}/reservations`),
};
export function validateImage(file: File) {
  if (!["image/jpeg", "image/png"].includes(file.type))
    throw new Error("Choose a JPG or PNG image.");
  if (file.size > 5 * 1024 * 1024)
    throw new Error("Each image must be 5 MB or smaller.");
}
