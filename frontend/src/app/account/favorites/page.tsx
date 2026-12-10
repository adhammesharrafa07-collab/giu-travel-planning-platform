'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { isAuthenticationError } from '@/lib/auth';
import { hotelApi, type Hotel } from '@/lib/hotels';
import { itineraries } from '@/features/itineraries/api';
import type { Trip } from '@/features/itineraries/model';

const hotelId = (hotel: Hotel) => hotel.id ?? hotel._id ?? '';
const cover = (hotel: Hotel) => {
  const image = hotel.photos?.[0];
  return typeof image === 'string' ? image : image?.url ?? image?.imageUrl ?? hotel.images?.[0]?.imageUrl;
};

export default function FavoritesPage() {
  const [items, setItems] = useState<Hotel[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  async function load() {
    setLoading(true); setError('');
    try { await api.currentUser(); const [result, savedTrips] = await Promise.all([hotelApi.favoriteHotels(), itineraries.favoriteList()]); setItems(result.items); setTrips(savedTrips.results); }
    catch (cause) {
      if (isAuthenticationError(cause)) { window.location.replace('/login?returnTo=%2Faccount%2Ffavorites'); return; }
      setError(cause instanceof Error ? cause.message : 'Could not load your saved stays.');
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, []);

  async function remove(hotel: Hotel) {
    const id = hotelId(hotel); setBusyId(id); setError('');
    try { await hotelApi.setHotelFavorite(id, false); setItems(current => current.filter(item => hotelId(item) !== id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not remove this stay.'); }
    finally { setBusyId(''); }
  }

  async function removeTrip(trip: Trip) {
    setBusyId(trip._id); setError('');
    try { await itineraries.setFavorite(trip._id, false); setTrips(current => current.filter(item => item._id !== trip._id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not remove this itinerary.'); }
    finally { setBusyId(''); }
  }

  return <main className="account-workspace"><header className="account-topbar"><Link className="account-brand compact-brand" href="/"><span className="account-brand-mark">✦</span><span><b>GIU Travel</b><small>PLAN WITH PURPOSE</small></span></Link><div className="account-top-actions"><Link className="account-button secondary" href="/hotels">Browse stays</Link><Link className="account-button secondary" href="/account">Account</Link></div></header>
    <section className="account-workspace-inner"><Link className="account-back-link" href="/account">← Account</Link><header className="account-page-title"><div><span className="account-kicker">YOUR TRAVEL COLLECTION</span><h1>Favorites</h1><p>Hotels and public itineraries you’ve kept close for a future trip.</p></div></header>
      {error && <div className="account-alert" role="alert">{error}<button className="account-button secondary" onClick={() => void load()}>Try again</button></div>}
      {loading ? <p className="quiet-status" role="status">Loading favorites…</p> : !items.length && !trips.length ? <section className="account-panel"><h2>No favorites yet</h2><p>Save hotels or public itineraries to keep them close for a future trip.</p><div className="account-favorite-actions"><Link className="account-button secondary" href="/hotels">Browse hotels</Link><Link className="account-button secondary" href="/itineraries/explore">Explore itineraries</Link></div></section> : <>
        {!!items.length && <><h2 className="account-favorites-heading">Saved stays</h2><div className="account-favorites-grid">{items.map(hotel => <article className="account-panel account-favorite-card" key={hotelId(hotel)}>{cover(hotel) && <Image src={cover(hotel)!} width={800} height={500} unoptimized alt="" />}<div><span className="account-kicker">{hotel.cityId ?? 'Hotel'} · {hotel.countryCode ?? ''}</span><h2>{hotel.name}</h2><p>{hotel.address ?? hotel.description ?? ''}</p><div className="account-favorite-actions"><Link className="account-button secondary" href={`/hotels/${encodeURIComponent(hotelId(hotel))}`}>View stay</Link><button className="account-button secondary" disabled={busyId === hotelId(hotel)} onClick={() => void remove(hotel)}>{busyId === hotelId(hotel) ? 'Removing…' : 'Remove'}</button></div></div></article>)}</div></>}
        {!!trips.length && <><h2 className="account-favorites-heading">Saved public itineraries</h2><div className="account-favorites-grid">{trips.map(trip => <article className="account-panel account-favorite-card" key={trip._id}><div><span className="account-kicker">PUBLIC ITINERARY · {trip.startDate}</span><h2>{trip.title}</h2><p>{trip.days.length} days · {trip.countryCode}</p><div className="account-favorite-actions"><Link className="account-button secondary" href={`/itineraries/explore/${encodeURIComponent(trip._id)}`}>View itinerary</Link><button className="account-button secondary" disabled={busyId === trip._id} onClick={() => void removeTrip(trip)}>{busyId === trip._id ? 'Removing…' : 'Remove'}</button></div></div></article>)}</div></>}
      </>}
    </section><footer className="account-workspace-footer"><span>GIU Travel · Your saved stays</span><b>Private to your account</b></footer>
  </main>;
}
