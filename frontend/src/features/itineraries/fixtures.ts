import { ApiRequestError, type CurrentUser } from "@/lib/api";
import type { Mutation } from "./api";
import { categories, cityName, countryName, nextDate, type Activity, type Day, type Entry, type Filters, type Result, type Summary, type Transport, type Trip, type TripInput } from "./model";

const previewDate = nextDate(new Date().toISOString().slice(0, 10), 30);
const uid = () => crypto.randomUUID();
let trips: Trip[] = [{
  _id: "cairo-weekend", ownerId: "u-1001", authorName: "Mariam Hassan", title: "A weekend in Cairo",
  countryCode: "EG", countryCodes: ["EG"], visibility: "public", startDate: previewDate,
  updatedAt: previewDate, clonedFrom: null, originalAuthorId: null, transportCosts: [],
  cityGroups: [{ cityId: "cairo", dayIds: ["cairo-day"], checkIn: previewDate, checkOut: nextDate(previewDate) }],
  days: [{
    _id: "cairo-day", cityId: "cairo", date: previewDate, order: 1, notes: "Start in central Cairo.",
    activities: [{ _id: "museum", title: "Egyptian Museum", description: "Explore the galleries.", time: "10:00", images: [] }],
    budgets: [{ _id: "lunch", amount: "350", currency: "EGP", category: "food", description: "Lunch" }],
  }],
}];
const reports = new Set<string>();

export function publicTripsForAuthor(authorId: string): Trip[] {
  return structuredClone(trips.filter((trip) => trip.ownerId === authorId && trip.visibility === "public"));
}

function get(id: string, owner: string | null) {
  const trip = trips.find((record) => record._id === id);
  if (!trip || (!owner && trip.visibility !== "public")) throw new ApiRequestError("Itinerary not found.", 404);
  if (owner && trip.ownerId !== owner) throw new ApiRequestError("Only the owner may access this itinerary.", 403);
  return structuredClone(trip);
}
function page(trips: Trip[], page: number, duration: number): Result {
  const matches = trips.filter((trip) => !duration || (trip.dayCount ?? trip.days.length) === duration)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { results: matches.slice((page - 1) * 10, page * 10), pagination: { page, totalPages: Math.ceil(matches.length / 10) } };
}
function derive(trip: Trip) {
  trip.updatedAt = new Date().toISOString();
  trip.cityGroups = [];
  trip.days.forEach((day, index) => {
    day.order = index + 1;
    day.date = nextDate(trip.startDate, index);
    const group = trip.cityGroups.at(-1);
    if (group?.cityId === day.cityId) {
      group.dayIds.push(day._id);
      group.checkOut = nextDate(day.date);
    } else {
      trip.cityGroups.push({ cityId: day.cityId, dayIds: [day._id], checkIn: day.date, checkOut: nextDate(day.date) });
    }
  });
  if (trip.transportCosts.some((entry) => {
    const from = trip.days.find((day) => day._id === entry.fromDayId);
    const to = trip.days.find((day) => day._id === entry.toDayId);
    return !from || !to || from.order >= to.order || from.cityId === to.cityId;
  })) throw new ApiRequestError("Transport must connect an earlier day to a later day in a different city.", 400);
}
function put(trip: Trip) {
  derive(trip);
  trips = [trip, ...trips.filter((record) => record._id !== trip._id)];
  return structuredClone(trip);
}
function mutate(action: Mutation, user: CurrentUser): Trip {
  const [, type, id, section, child, collection] = action.path.split("/");
  const { method, body } = action;
  if (type === "itineraries" && !id) {
    const values = body as TripInput;
    return put({ ...values, _id: uid(), ownerId: user.id!, authorName: user.name, countryCode: values.countryCodes[0],
      updatedAt: "", clonedFrom: null, originalAuthorId: null, days: [], transportCosts: [], cityGroups: [] });
  }
  if (type === "itineraries" && section === "clone") {
    const trip = get(id, null);
    const ids = new Map(trip.days.map((day) => [day._id, uid()]));
    trip.days.forEach((day) => {
      day._id = ids.get(day._id)!;
      const activityIds = new Map(day.activities.map((activity) => [activity._id, uid()]));
      day.activities.forEach((activity) => {
        activity._id = activityIds.get(activity._id)!;
        activity.images.forEach((image) => { image._id = uid(); });
      });
      day.budgets.forEach((entry) => {
        entry._id = uid();
        entry.activityId = entry.activityId ? activityIds.get(entry.activityId) : undefined;
      });
    });
    trip.transportCosts = trip.transportCosts.map((entry) => ({ ...entry, _id: uid(), fromDayId: ids.get(entry.fromDayId)!, toDayId: ids.get(entry.toDayId)! }));
    return put({ ...trip, _id: uid(), ownerId: user.id!, originalAuthorId: trip.ownerId, originalAuthorName: trip.authorName, authorName: user.name, clonedFrom: id, visibility: "private" });
  }
  const parent = trips.find((trip) => type === "activities" ? trip.days.some((day) => day.activities.some((a) => a._id === id))
    : type === "budgets" ? trip.days.some((day) => day.budgets.some((entry) => entry._id === id))
    : type === "transport-costs" ? trip.transportCosts.some((entry) => entry._id === id) : trip._id === id);
  const trip = get(parent?._id ?? id, user.id!);

  function updateChild<T extends { _id: string }>(records: T[]) {
    const record = records.find((value) => value._id === id)!;
    if (method === "DELETE") records.splice(records.indexOf(record), 1);
    else Object.assign(record, body, "amount" in (body ?? {}) ? { amount: String((body as { amount: number }).amount) } : {});
  }
  function saveActivity(day: Day, activity: Activity, input: object | undefined) {
    const { cost, ...fields } = (input ?? {}) as Partial<Activity> & { cost?: { amount: number; currency: string } | null };
    Object.assign(activity, fields);
    if (cost !== undefined) {
      const old = day.budgets.find((entry) => entry.activityId === activity._id);
      day.budgets = day.budgets.filter((entry) => entry.activityId !== activity._id);
      if (cost) day.budgets.push({ _id: old?._id ?? uid(), activityId: activity._id, amount: String(cost.amount),
        currency: cost.currency, description: activity.title, category: "activities" });
    }
  }
  if (type === "activities") {
    const activityDay = trip.days.find((day) => day.activities.some((activity) => activity._id === id))!;
    const siblings = activityDay.activities;
    const activity = siblings.find((record) => record._id === id)!;
    if (section === "images") {
      if (method === "DELETE") activity.images = activity.images.filter((image) => image._id !== child);
      else activity.images.push({ _id: uid(), imageUrl: URL.createObjectURL((body as FormData).get("file") as File) });
    } else if (method === "DELETE") {
      updateChild(siblings);
      activityDay.budgets = activityDay.budgets.filter((entry) => entry.activityId !== id);
    } else saveActivity(activityDay, activity, body);
  } else if (type === "budgets") updateChild(trip.days.find((day) => day.budgets.some((entry) => entry._id === id))!.budgets);
  else if (type === "transport-costs") updateChild(trip.transportCosts);
  else if (section === "transport-costs") trip.transportCosts.push({ ...body, _id: uid(), amount: String((body as { amount: number }).amount) } as Transport);
  else if (section === "days") {
    const day = trip.days.find((value) => value._id === child);
    if (!child) trip.days.push({ ...(body as Pick<Day, "cityId" | "notes">), _id: uid(), date: "", order: 0, activities: [], budgets: [] });
    else if (child === "reorder") trip.days = (body as { dayIds: string[] }).dayIds.map((dayId) => trip.days.find((value) => value._id === dayId)!);
    else if (day && collection === "activities") {
      const activity: Activity = { _id: uid(), title: "", description: "", time: null, images: [] };
      saveActivity(day, activity, body);
      day.activities.push(activity);
    }
    else if (day && collection === "budgets") day.budgets.push({ ...body, _id: uid(), amount: String((body as { amount: number }).amount) } as Entry);
    else if (method === "DELETE") {
      trip.days = trip.days.filter((value) => value._id !== child);
      trip.transportCosts = trip.transportCosts.filter((entry) => entry.fromDayId !== child && entry.toDayId !== child);
    } else Object.assign(day!, body);
  } else if (method === "DELETE") {
    trips = trips.filter((record) => record._id !== id);
    return trip;
  } else {
    const values = body as TripInput;
    Object.assign(trip, values, { countryCode: values.countryCodes[0] });
  }
  return put(trip);
}
export const preview = {
  get, mutate, page,
  list(index: number, owner: string | null, filters?: Filters) {
    return page(trips.filter((trip) => owner ? trip.ownerId === owner : trip.visibility === "public" &&
      (!filters?.minDays || trip.days.length >= filters.minDays) &&
      (!filters?.maxDays || trip.days.length <= filters.maxDays) &&
      (!filters?.q || [trip.title, ...trip.countryCodes.map(countryName), ...trip.days.map(day => cityName(day.cityId))]
        .some(text => text.toLowerCase().includes(filters.q.toLowerCase()))) &&
      (!filters?.countryCode || trip.countryCodes.includes(filters.countryCode)) &&
      (!filters?.cityId || trip.days.some((day) => day.cityId === filters.cityId))), index, filters?.duration ?? 0);
  },
  report(id: string, owner: string) {
    get(id, null);
    const key = owner + "/" + id;
    if (reports.has(key)) throw new ApiRequestError("You already reported this itinerary.", 409);
    reports.add(key);
  },
  summary(trip: Trip, currency: string): Summary {
    const entries = trip.days.flatMap((day) => day.budgets);
    if ([...entries, ...trip.transportCosts].some((entry) => entry.currency !== currency)) {
      throw new ApiRequestError("Exchange rates are unavailable in preview mode. Original amounts are shown.", 503);
    }
    const sum = (records: { amount: string }[]) => String(records.reduce((total, entry) => total + Number(entry.amount), 0));
    const convert = <T extends { amount: string }>(entry: T) => ({ ...entry, convertedAmount: entry.amount });
    return {
      currency, exchangeRate: null,
      days: trip.days.map((day) => ({ dayId: day._id, total: sum(day.budgets), entries: day.budgets.map(convert) })),
      categories: Object.fromEntries(Object.keys(categories).map((category) => [category, sum(entries.filter((entry) => entry.category === category))])) as Summary["categories"],
      transport: trip.transportCosts.map(convert), transportTotal: sum(trip.transportCosts), total: sum([...entries, ...trip.transportCosts]),
    };
  },
};
