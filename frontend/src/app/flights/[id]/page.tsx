import { DetailScreen } from '@/features/flights/detail';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Flight details' };

export default async function FlightPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  return <DetailScreen id={id} back={typeof query.back === 'string' ? query.back : ''} round={query.round === '1'}
    party={{ adults: Number(query.adults ?? 1), children: Number(query.children ?? 0), infants: Number(query.infants ?? 0) }} />;
}
