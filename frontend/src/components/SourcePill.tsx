import { Ban, BedDouble, Globe, Plane, UserRound, type LucideIcon } from 'lucide-react';
import { bookingSource, getSourceLabel } from './owner/bookingActivityUtils';
import type { BookingRecord } from './bookingFormat';

const LOOK: Record<string, { icon: LucideIcon; tone: string }> = {
  airbnb: { icon: Plane, tone: 'bg-air-tint text-air' },
  booking: { icon: BedDouble, tone: 'bg-info-tint text-info' },
  direct: { icon: UserRound, tone: 'bg-tint text-accent' },
  blocked: { icon: Ban, tone: 'bg-line text-ink' },
};

type Origin = Pick<BookingRecord, 'source' | 'channel_name' | 'price'>;

/** Icon, colours and name for where a booking comes from. */
export function sourceLook(b: Origin, fr: boolean) {
  const source = bookingSource(b);
  const look = LOOK[source] || { icon: Globe, tone: 'bg-line text-ink' };
  return { ...look, source, label: getSourceLabel(source, fr) };
}

export default function SourcePill({ booking, fr }: { booking: Origin; fr: boolean }) {
  const { icon: Icon, tone, label } = sourceLook(booking, fr);
  if (!label) return null;
  return <span className={`pill ${tone}`}><Icon size={14} aria-hidden />{label}</span>;
}
