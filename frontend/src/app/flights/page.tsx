import { SearchScreen } from '@/features/flights/search';

export const dynamic = 'force-dynamic';

export default async function FlightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') query.set(key, value);
  }
  const filters = new URLSearchParams(query);
  filters.delete('outboundPage');
  filters.delete('inboundPage');
  return <SearchScreen key={filters.toString()} query={query.toString()} />;
}
