// The three made-up homes, and what a night costs in each: used by the pretend Smoobu, PriceLabs and the past stays.

export interface Home {
  apartment: number; name: string; label: string; place: string; address: string; color: string;
  bedrooms: number; capacity: number; base: number; min: number; max: number; cleaning: number; sunday: number;
  purchase: number; works: number; charges: number; loan: number;
}

export const HOMES: Home[] = [
  { apartment: 910001, name: 'Villa des Pins', label: 'Villa', place: 'à la villa', address: '12 chemin des Pins, 13600 La Ciotat', color: '#0D7A68',
    bedrooms: 3, capacity: 8, base: 185, min: 120, max: 420, cleaning: 90, sunday: 110, purchase: 420000, works: 35000, charges: 280, loan: 1650 },
  { apartment: 910002, name: 'Studio du Port', label: 'Studio', place: 'au studio', address: '4 quai du Port, 13002 Marseille', color: '#3B82F6',
    bedrooms: 1, capacity: 2, base: 78, min: 52, max: 170, cleaning: 40, sunday: 50, purchase: 148000, works: 12000, charges: 95, loan: 590 },
  { apartment: 910003, name: 'Appartement Canal', label: 'Canal', place: 'au canal', address: '27 quai de Valmy, 75010 Paris', color: '#F59E0B',
    bedrooms: 2, capacity: 4, base: 128, min: 85, max: 290, cleaning: 60, sunday: 75, purchase: 365000, works: 18000, charges: 210, loan: 1380 },
];

/** Same answer every time for the same words. 0 to 1. */
export function chance(...seed: (string | number)[]): number {
  let h = 2166136261;
  for (const ch of seed.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const MONTHS = [0.8, 0.82, 0.88, 1, 1.08, 1.2, 1.45, 1.5, 1.12, 0.98, 0.82, 1.02];

export function nightPrice(home: Home, date: string): number {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const weekend = weekday === 5 || weekday === 6 ? 1.18 : 1;
  const price = home.base * MONTHS[Number(date.slice(5, 7)) - 1] * weekend * (0.96 + 0.08 * chance(home.apartment, date));
  return Math.round(Math.min(home.max, Math.max(home.min, price)));
}
