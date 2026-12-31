import {
  Accessibility, ArrowUpDown, Baby, BedDouble, CalendarDays, CalendarX2, Car, Check, ChevronLeft, ChevronRight, ClipboardList, Clock, CookingPot, CreditCard,
  DoorOpen, FileText, Flame, Globe, Mail, MapPin, Moon, Pause, Play, ShieldCheck, Snowflake, Star, Sun, Trees, Tv, Users, Utensils, WashingMachine, Waves,
  Wifi, X, Camera, Monitor, KeyRound, Lock, Phone, MessageSquare, type LucideIcon,
} from 'lucide-react';

/** Names a site's content can use (highlights, features) and those of the page itself. */
const ICONS: Record<string, LucideIcon> = {
  pool: Waves, wifi: Wifi, car: Car, ac: Snowflake, tv: Tv, kitchen: Utensils, washer: WashingMachine, desk: Monitor, baby: Baby, tree: Trees,
  grill: Flame, bed: BedDouble, lift: ArrowUpDown, pot: CookingPot, access: Accessibility,
  clock: Clock, door: DoorOpen, rules: ClipboardList, calendar: CalendarDays, cancel: CalendarX2, x: X, globe: Globe, sun: Sun, moon: Moon, star: Star, shield: ShieldCheck,
  card: CreditCard, file: FileText, left: ChevronLeft, right: ChevronRight, check: Check, pin: MapPin, pause: Pause, play: Play, users: Users, mail: Mail,
  key: KeyRound, lock: Lock, phone: Phone, message: MessageSquare, camera: Camera,
};

export default function Icon({ name }: { name: string }) {
  const Shape = ICONS[name] ?? Check;
  return <Shape className="i" size={20} strokeWidth={1.5} aria-hidden />;
}
