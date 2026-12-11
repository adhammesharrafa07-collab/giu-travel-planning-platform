'use client';

import { waitForPayment } from '@/lib/payment-status';
import { fetchWithSession } from '@/lib/session-fetch';
import { demoMode as demo, isDemoHotelProviderActive } from '@/lib/api';
import { PLATFORM_CURRENCY } from './currency';

export type Page<T> = { items: T[]; pagination: { page: number; limit: number; total: number; totalPages: number } };
export type Hotel = { id?: string; _id?: string; name: string; isActive?: boolean; cityId?: string; countryCode?: string; address?: string; description?: string; starRating?: number; averageRating?: number | null; amenities?: string[]; photos?: Array<{ url?: string; imageUrl?: string } | string>; images?: Array<{ imageUrl?: string }>; policies?: { checkInTime?: string; checkOutTime?: string; cancellationPolicy?: string; cancellationRules?: Array<{ hoursBeforeCheckIn: number; refundPercentage: number }> }; checkInTime?: string; checkOutTime?: string; rooms?: Room[]; lowestPrice?: number; availableRoomCount?: number };
export type Room = { id?: string; _id?: string; roomName?: string; roomType?: string; beds?: number; capacity: number; pricePerNight: number; nightlyPrices?: number[]; totalStayPrice?: number };
export type HotelBooking = { id?: string; _id?: string; hotelId: Hotel | string; rooms: Array<{ roomId: string; roomType?: string; adults?: number; childrenAges?: number[]; pricePerNight: number; nightlyPrices?: number[] }>; checkIn: string; checkOut: string; guests: number; quotedTotal: number; currency: string; status: string; bookingReference?: string | null; reference?: string; holdExpiresAt?: string; completedAt?: string; cancellationPolicySnapshot?: Hotel['policies'] };
export type Review = { id?: string; _id?: string; bookingId?: string; hotelId?: string; authorId?: string; authorName?: string; author?: { name?: string }; rating: number; comment: string; createdAt: string; moderatorReply?: { text: string; repliedAt?: string } | null };
export type ReviewsPage = Page<Review> & { averageRating: number | null; ratingCount: number };
export type HotelRefund = { id?:string; _id?:string; bookingId:string; amount:number; currency:string; status:string; bookingType?:string };
export type HotelReportReason = 'spam'|'harassment'|'inappropriate_content'|'fraud'|'other';
export type HotelNotification = { id?:string; _id?:string; type:string; message:string; meta?:Record<string,unknown>; isRead?:boolean };
export class HotelApiError extends Error { constructor(message: string, public status: number) { super(message); } }
const base = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:3001/api').replace(/\/$/, '');
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try { response = await fetchWithSession(base, path, { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } }); }
  catch { throw new Error(`Cannot reach the API at ${base}. Check your connection and try again.`); }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) { const m = data?.message; throw new HotelApiError(Array.isArray(m) ? m.join(' · ') : m || `Request failed (${response.status})`, response.status); }
  return data as T;
}
const id = (x: { id?: string; _id?: string }) => x.id ?? x._id ?? '';
const normalizeHotel = (hotel:Hotel):Hotel => ({...hotel,photos:hotel.photos??hotel.images?.map(image=>({imageUrl:image.imageUrl}))});
const demoHotels: Hotel[] = [
  { id: 'demo-cairo', name: 'The Garden Cairo', cityId: 'cairo', countryCode: 'EG', address: 'Garden City, Cairo', description: 'A calm boutique stay close to the Nile and central Cairo.', starRating: 4, amenities: ['wifi', 'pool', 'breakfast'], lowestPrice: 95, policies: { checkInTime: '14:00', checkOutTime: '11:00', cancellationPolicy: 'Free cancellation until 48 hours before check-in.', cancellationRules: [{ hoursBeforeCheckIn: 48, refundPercentage: 100 }, { hoursBeforeCheckIn: 0, refundPercentage: 0 }] }, rooms: [{ id: 'demo-room-a', roomName: 'Garden King', roomType: 'Deluxe', beds: 1, capacity: 2, pricePerNight: 95, totalStayPrice: 190 }, { id: 'demo-room-b', roomName: 'Family Suite', roomType: 'Suite', beds: 2, capacity: 4, pricePerNight: 160, totalStayPrice: 320 }] },
  { id: 'demo-hurghada', name: 'Sea Glass Resort', cityId: 'hurghada', countryCode: 'EG', address: 'Red Sea Coast, Hurghada', description: 'Light-filled resort rooms beside the Red Sea.', starRating: 5, amenities: ['wifi', 'pool', 'beach'], lowestPrice: 140, policies: { checkInTime: '15:00', checkOutTime: '12:00', cancellationPolicy: 'Cancellation terms are shown before booking.' }, rooms: [{ id: 'demo-room-c', roomName: 'Sea View Room', roomType: 'Double', beds: 1, capacity: 3, pricePerNight: 140, totalStayPrice: 280 }] },
];
const demoBookings: HotelBooking[] = [];
let demoReviews: Array<Review & {hotelId?:string}> = [];
const demoRefunds: HotelRefund[] = [];
const demoReportedReviewIds = new Set<string>();
const demoFavoriteHotelIds = new Set<string>();
function paramsOf(input: Record<string, string | number | string[] | undefined>) { const q = new URLSearchParams(); Object.entries(input).forEach(([k,v]) => { if (Array.isArray(v)) { if(v.length) q.set(k,v.join(',')); } else if(v !== undefined && v !== '') q.set(k,String(v)); }); return q.toString(); }

export const hotelApi = {
  async favoriteHotels(page = 1): Promise<Page<Hotel>> {
    if (demo) {
      const items = demoHotels.filter((hotel) => demoFavoriteHotelIds.has(id(hotel)));
      return { items, pagination: { page, limit: 10, total: items.length, totalPages: items.length ? 1 : 0 } };
    }
    return request<Page<Hotel>>(`/users/me/favorites/hotels?page=${page}&limit=10`);
  },
  async setHotelFavorite(hotelId: string, favorited: boolean): Promise<void> {
    if (demo) {
      if (favorited) demoFavoriteHotelIds.add(hotelId);
      else demoFavoriteHotelIds.delete(hotelId);
      return;
    }
    await request(`/users/me/favorites/hotels/${encodeURIComponent(hotelId)}`, { method: favorited ? 'POST' : 'DELETE' });
  },
  async search(input: Record<string, string | number | string[] | undefined>): Promise<Page<Hotel> & { results?: Hotel[] }> {
    const destination=typeof input.destination==='string'?input.destination.trim().toLowerCase().replace(/\s+/g,'_'):input.destination;
    const query={...input,destination};
    if (demo) { const city=String(destination||''); const country=String(input.countryCode||'').toUpperCase(); const rows=demoHotels.filter(h=>isDemoHotelProviderActive(h.name)&&(!city||h.cityId===city||h.name.toLowerCase().includes(city))&&(!country||h.countryCode===country)).map(h=>({...h,isActive:true,availableRoomCount:h.rooms?.length??0})); return { results: rows, items: rows, pagination: { page: 1, limit: 10, total: rows.length, totalPages: 1 } }; }
    const data=await request<{results?:Hotel[];items?:Hotel[];pagination:Page<Hotel>['pagination']}>(`/hotels/search?${paramsOf(query)}`); const rows=(data.results??data.items??[]).map(normalizeHotel);return { ...data, results:rows,items:rows };
  },
  async hotel(hotelId: string): Promise<Hotel> { if(demo) { const h=demoHotels.find(x=>id(x)===hotelId); if(!h) throw new HotelApiError('Hotel not found',404); return {...h,isActive:isDemoHotelProviderActive(h.name)}; } return normalizeHotel(await request<Hotel>(`/hotels/${hotelId}`)); },
  async roomsForStay(hotelId: string, stay: { checkIn: string; checkOut: string }) {
    const rooms: Room[] = [];
    for (let page = 1; ; page++) {
      const result = await hotelApi.availableRooms(hotelId, { ...stay, page, limit: 10 });
      rooms.push(...result.availableRooms);
      if (!result.availableRooms.length || rooms.length >= result.count) return rooms;
    }
  },
  async availableRooms(hotelId: string, input: {checkIn:string;checkOut:string;guests?:number;page?:number;limit?:number}): Promise<{availableRooms:Room[];count:number}> { if(demo) { const hotel=demoHotels.find(h=>id(h)===hotelId); const rooms=hotel&&isDemoHotelProviderActive(hotel.name)?hotel.rooms??[]:[]; return {availableRooms:rooms,count:rooms.length}; } const data=await request<{availableRooms?:Room[];rooms?:Room[];count?:number}>(`/hotels/${hotelId}/rooms/available?${paramsOf(input)}`);return {availableRooms:data.availableRooms??data.rooms??[],count:data.count??0}; },
  async reviews(hotelId: string, page=1): Promise<ReviewsPage> { if(demo) {const all=demoReviews.filter(r=>r.hotelId===hotelId);return {items:all.slice((page-1)*10,page*10),averageRating:all.length?all.reduce((s,r)=>s+r.rating,0)/all.length:null,ratingCount:all.length,pagination:{page,limit:10,total:all.length,totalPages:Math.ceil(all.length/10)}};} const data=await request<{data?:Review[];items?:Review[];averageRating:number|null;ratingCount:number;pagination:{page:number;limit:number;total:number;pages?:number;totalPages?:number}}>(`/hotels/${hotelId}/reviews?page=${page}&limit=10&sort=newest`);return {items:data.data??data.items??[],averageRating:data.averageRating,ratingCount:data.ratingCount,pagination:{page:data.pagination.page,limit:data.pagination.limit,total:data.pagination.total,totalPages:data.pagination.pages??data.pagination.totalPages??0}}; },
  async bookings(page=1): Promise<Page<HotelBooking> & {bookings?:HotelBooking[];groups?:Record<string,HotelBooking[]>}> { if(demo) {const start=(page-1)*10;return {items:demoBookings.slice(start,start+10),pagination:{page,limit:10,total:demoBookings.length,totalPages:Math.ceil(demoBookings.length/10)},groups:{upcoming:demoBookings.filter(b=>b.status==='confirmed'),past:demoBookings.filter(b=>b.status==='completed'),cancelled:demoBookings.filter(b=>['cancelled','expired','failed'].includes(b.status))}};} const data=await request<{items?:HotelBooking[];bookings?:HotelBooking[];pagination:Page<HotelBooking>['pagination'];groups?:Record<string,HotelBooking[]>}>(`/hotel-bookings?page=${page}&limit=10`); return {...data,items:data.bookings??data.items??[]}; },
  async createBooking(input: {hotelId:string;roomIds:string[];checkIn:string;checkOut:string;roomGuests:Array<{roomId:string;adults:number;childrenAges:number[]}>;guests:number;policyAccepted:true}): Promise<HotelBooking> { if(demo){ const h=demoHotels.find(x=>id(x)===input.hotelId); if(!h||!isDemoHotelProviderActive(h.name)) throw new HotelApiError('This hotel is not available for new bookings.',409); const rooms=h.rooms!.filter(r=>input.roomIds.includes(id(r))); const nights=Math.max(1,(Date.parse(input.checkOut)-Date.parse(input.checkIn))/86400000); const b:HotelBooking={id:`demo-booking-${Date.now()}`,hotelId:h,rooms:rooms.map((r,i)=>({roomId:id(r),roomType:r.roomType,adults:input.roomGuests[i]?.adults??1,childrenAges:input.roomGuests[i]?.childrenAges??[],pricePerNight:r.pricePerNight}),),checkIn:input.checkIn,checkOut:input.checkOut,guests:input.guests,quotedTotal:rooms.reduce((s,r)=>s+r.pricePerNight,0)*nights,currency:PLATFORM_CURRENCY,status:'held',holdExpiresAt:new Date(Date.now()+10*60_000).toISOString(),cancellationPolicySnapshot:h.policies}; demoBookings.unshift(b); return b; } return request('/hotel-bookings',{method:'POST',body:JSON.stringify(input)}); },
  async createIntent(bookingId:string): Promise<{payment: {id?:string;_id?:string};clientSecret:string}> { if(demo) return {payment:{id:`demo-payment-${Date.now()}`},clientSecret:''}; return request(`/hotel-bookings/${bookingId}/payments/intent`,{method:'POST',body:JSON.stringify({idempotencyKey:`hotel-${bookingId}-${Date.now()}`})}); },
  async retryPayment(paymentId:string): Promise<{payment:{id?:string;_id?:string};clientSecret:string}>{if(demo)return {payment:{id:`demo-payment-${Date.now()}`},clientSecret:''};return request(`/payments/${paymentId}/retry`,{method:'POST'});},
  async confirmPayment(paymentId:string,bookingId:string): Promise<HotelBooking> { if(demo){const b=demoBookings.find(x=>id(x)===bookingId); if(b)b.status='confirmed'; return b!;} await request(`/payments/${paymentId}/confirm`,{method:'POST'});
    await waitForPayment(() => request<{status: string}>(`/payments/${paymentId}`));
    return hotelApi.bookingDetail(bookingId); },
  async bookingDetail(bookingId:string): Promise<HotelBooking> { if(demo) {const b=demoBookings.find(x=>id(x)===bookingId); if(!b) throw new HotelApiError('Booking not found',404); return b;} return request(`/hotel-bookings/${bookingId}`); },
  async refundQuote(bookingId:string): Promise<Record<string,unknown>> { if(demo) return {refundAmount:0,currency:PLATFORM_CURRENCY,refundPercentage:0}; return request(`/hotel-bookings/${bookingId}/refund-quote`); },
  async refunds():Promise<HotelRefund[]>{if(demo)return demoRefunds;const data=await request<Page<HotelRefund>>('/refunds?page=1&limit=100');return data.items.filter(r=>r.bookingType==='hotel');},
  async cancelBooking(bookingId:string): Promise<HotelBooking|HotelRefund|{cancelled:true;refundAmount:number;currency:string}> { if(demo){const b=demoBookings.find(x=>id(x)===bookingId)!;b.status='cancelled';return b;} return request(`/hotel-bookings/${bookingId}/cancel`,{method:'POST'}); },
  async createReview(bookingId:string,input:{rating:number;comment:string}):Promise<Review>{if(demo){const b=demoBookings.find(x=>id(x)===bookingId);const row:Review & {hotelId?:string}={id:`demo-review-${Date.now()}`,hotelId:typeof b?.hotelId==='string'?b.hotelId:id(b?.hotelId as Hotel),authorName:'Demo traveler',...input,createdAt:new Date().toISOString()};demoReviews.unshift(row);return row;}return request(`/hotel-bookings/${bookingId}/review`,{method:'POST',body:JSON.stringify(input)});},
  async updateReview(reviewId:string,input:{rating:number;comment:string}):Promise<Review>{if(demo){const row=demoReviews.find(x=>id(x)===reviewId);if(!row)throw new HotelApiError('Review not found',404);Object.assign(row,input);return row;}return request(`/reviews/${reviewId}`,{method:'PATCH',body:JSON.stringify(input)});},
  async deleteReview(reviewId:string):Promise<void>{if(demo){demoReviews=demoReviews.filter(x=>id(x)!==reviewId);return;}await request(`/reviews/${reviewId}`,{method:'DELETE'});},
  async reportReview(reviewId:string,reason:HotelReportReason,description:string):Promise<void>{if(demo){if(demoReportedReviewIds.has(reviewId))throw new HotelApiError('You already reported this review.',409);demoReportedReviewIds.add(reviewId);return;}await request('/reports',{method:'POST',body:JSON.stringify({targetType:'review',targetId:reviewId,reason,description})});},
  async acknowledgeBookingNotification(bookingId:string):Promise<boolean>{if(demo)return true;const result=await request<{notifications?:HotelNotification[];items?:HotelNotification[];data?:HotelNotification[]}>(`/notifications?page=1&limit=100`);const rows=result.notifications??result.items??result.data??[];const notification=rows.find(n=>n.type==='booking_confirmed'&&String(n.meta?.bookingId??'')===bookingId);if(!notification)return false;const notificationId=id(notification);if(!notificationId)return false;if(!notification.isRead)await request(`/notifications/${notificationId}/read`,{method:'PATCH'});return true;},
};
