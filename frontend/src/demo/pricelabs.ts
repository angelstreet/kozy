// Pretend PriceLabs: the calls Kozy makes (backend/src/pricing/pricelabs.ts).
import { addDays, daysBetween, today } from './dates';
import { chance, HOMES, nightPrice } from './homes';

const LABELS = ['25th Percentile', '50th Percentile', '75th Percentile', '90th Percentile'];
const DEMAND = ['Low Demand', 'Normal Demand', 'Good Demand', 'High Demand'];

/** Does PriceLabs send its own prices for this home? Kept until the page is reloaded. */
const pushing = new Map<string, boolean>();

export function priceLabs(url: URL, body: any): Response {
  if (url.pathname === '/v1/listings') {
    for (const l of body?.listings ?? []) if (l.push_enabled) pushing.set(String(l.id), l.push_enabled === 'true');
    return Response.json({ listings: HOMES.map((h) => ({ id: String(h.apartment), pms: 'smoobu', no_of_bedrooms: h.bedrooms, min: h.min, base: h.base, max: h.max, push_enabled: pushing.get(String(h.apartment)) ?? true })) });
  }
  if (url.pathname === '/v1/listing_prices') {
    const { id, dateFrom, dateTo } = body.listings[0];
    const home = HOMES.find((h) => String(h.apartment) === String(id));
    if (!home) return Response.json([]);
    const data = Array.from({ length: daysBetween(dateFrom, dateTo) + 1 }, (_, i) => {
      const date = addDays(dateFrom, i);
      const swing = chance('pricelabs', id, date);
      const price = Math.round(nightPrice(home, date) * (0.94 + 0.16 * swing));
      return { date, price: Math.min(home.max, Math.max(home.min, price)), uncustomized_price: price, min_stay: home.bedrooms > 2 ? 3 : 2, demand_desc: DEMAND[Math.floor(swing * 4)] };
    });
    return Response.json([{ id, pms: 'smoobu', data }]);
  }
  if (url.pathname === '/v1/neighborhood_data') {
    const home = HOMES.find((h) => String(h.apartment) === url.searchParams.get('listing_id'));
    if (!home) return Response.json({ data: {} });
    const days = Array.from({ length: 365 }, (_, i) => addDays(today(), i));
    const levels = [0.78, 1, 1.24, 1.55];
    return Response.json({ data: { 'Future Percentile Prices': { Labels: LABELS, Category: { [String(home.bedrooms)]: {
      X_values: days, Y_values: levels.map((l) => days.map((d) => Math.round(nightPrice(home, d) * l * (0.97 + 0.06 * chance('market', d))))),
    } } } } });
  }
  return new Response('Not found', { status: 404 });
}
