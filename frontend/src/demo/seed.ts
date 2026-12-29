// Fills the demo: a host with three homes, three cleaners, guests, past cleanings, messages and prices. Whatever Kozy
// can work out by itself (bookings, cleanings, plannings) is left to the real API, so that it looks as it would for a
// host who has been using it for a while.
import type { Database, SqlValue } from 'sql.js';
import { addDays, daysBetween, today as parisToday } from './dates';
import { chance, HOMES } from './homes';
import { DEMO_CLEANER, DEMO_OWNER } from './mode';
import { addMessage, saveReservation, type Reservation } from './smoobu';
import { daysAgo, makeStays } from './stays';

export type Call = (method: string, path: string, body?: unknown, user?: string) => Promise<any>;

const TEMPLATES = [
  { key: 'confirmation', name: 'Merci pour la réservation', anchor: 'booking', offset_days: 0, send_time: null,
    subject_fr: 'Votre réservation', subject_en: 'Your booking',
    body_fr: 'Bonjour {first_name},\nMerci pour votre réservation du {arrival} au {departure} ({nights}, {guests}). Je vous écris quelques jours avant votre arrivée avec toutes les informations.',
    body_en: 'Hello {first_name},\nThank you for booking from {arrival} to {departure} ({nights}, {guests}). I will write a few days before you arrive with everything you need.' },
  { key: 'pre_arrival', name: 'Avant l’arrivée', anchor: 'arrival', offset_days: -2, send_time: '10:00', subject_fr: 'Votre arrivée', subject_en: 'Your arrival',
    body_fr: 'Bonjour {first_name},\nVotre séjour approche ! Arrivée {arrival} à partir de {checkin}.\nCode de la boîte à clés : [k_door]\nWifi : [k_wifi]\nParking : [k_parking]',
    body_en: 'Hello {first_name},\nYour stay is coming up! Check-in on {arrival} from {checkin}.\nKey box code: [k_door]\nWifi: [k_wifi]\nParking: [k_parking]' },
  { key: 'checkout_reminder', name: 'Veille du départ', anchor: 'departure', offset_days: -1, send_time: '18:00', subject_fr: 'Votre départ', subject_en: 'Your departure',
    body_fr: 'Bonjour {first_name},\nLe départ est prévu demain avant {checkout}. Laissez simplement les clés dans la boîte. Bon retour !',
    body_en: 'Hello {first_name},\nCheck-out is tomorrow before {checkout}. Just leave the keys in the box. Have a safe trip!' },
  { key: 'review', name: 'Demande d’avis', anchor: 'departure', offset_days: 1, send_time: '11:00', subject_fr: 'Merci', subject_en: 'Thank you',
    body_fr: 'Bonjour {first_name},\nMerci pour votre séjour. Un petit avis nous aiderait beaucoup !', body_en: 'Hello {first_name},\nThank you for staying with us. A short review would help us a lot!' },
  { key: 'reply_parking', name: 'Parking', anchor: 'manual', offset_days: 0, send_time: null, subject_fr: null, subject_en: null,
    body_fr: 'Bonjour {first_name}, voici pour le parking : [k_parking]', body_en: 'Hello {first_name}, here is the parking: [k_parking]' },
  { key: 'reply_address', name: 'Adresse et transports', anchor: 'manual', offset_days: 0, send_time: null, subject_fr: null, subject_en: null,
    body_fr: 'Bonjour {first_name}, voici l’adresse : [k_address]. Le bus s’arrête à 5 minutes à pied.',
    body_en: 'Hello {first_name}, here is the address: [k_address]. The bus stops 5 minutes away on foot.' },
];
const PLACEHOLDERS: Record<string, [string, string, string]> = {
  910001: ['1234', 'VillaDemo / bienvenue', 'devant la villa'], 910002: ['5678', 'StudioDemo / bienvenue', 'Parking Vieux-Port, 200 m'], 910003: ['9012', 'CanalDemo / bienvenue', 'place 12, sous-sol'],
};

/** [who, French, English], for one stay each, the last one left without an answer when the guest wrote it. */
const TALKS: ['guest' | 'host', string, string][][] = [
  [['guest', 'Bonjour, est-il possible d’arriver vers 14h ?', 'Hello, could we arrive around 2pm?']],
  [['guest', 'Bonjour, y a-t-il un lit bébé ?', 'Hi, do you have a baby cot?'], ['host', 'Bonjour, oui, je vous l’installe.', 'Hello, yes, I will set it up for you.'],
    ['guest', 'Parfait, merci ! Et une chaise haute ?', 'Perfect, thank you! And a high chair?']],
  [['guest', 'Le wifi ne fonctionne pas, pouvez-vous nous aider ?', 'The wifi is not working, can you help?'],
    ['host', 'Pouvez-vous débrancher la box une minute ?', 'Could you unplug the box for a minute?'], ['guest', 'C’est bon, ça marche !', 'All good, it works now!'],
    ['host', 'Super, bon séjour !', 'Great, enjoy your stay!']],
  [['guest', 'Bonjour, où peut-on se garer ?', 'Hello, where can we park?'], ['host', 'Il y a un parking public à 200 m.', 'There is a public car park 200 m away.']],
];

export async function seedDemo(db: Database, call: Call) {
  const today = parisToday();
  await call('GET', '/me'); // the first call creates the tables
  const insert = (table: string, row: Record<string, SqlValue>) => {
    const keys = Object.keys(row);
    db.run(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, Object.values(row));
    return Number(db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
  };

  const stays = makeStays(today);
  db.run('BEGIN');
  stays.forEach(saveReservation);
  db.run('COMMIT');

  // Homes and cleaners
  const homes = HOMES.map((h) => insert('property', {
    name: h.name, address: h.address, color: h.color, checkin_time: '16:00', checkout_time: '11:00', cleaning_mins: h.bedrooms * 60, rate: h.cleaning,
    sunday_rate: h.sunday, enabled: 1, user_id: DEMO_OWNER, smoobu_apartment_id: h.apartment, cleaning_label: h.label, cleaning_place: h.place,
    cleaning_show_guests: h.capacity > 4 ? 1 : 0, purchase_price: h.purchase, travaux: h.works, monthly_charges: h.charges, credit_mensuel: h.loan,
  }));
  const cleaners: Record<string, SqlValue>[] = [
    { name: 'Maria', phone: '+33639980001', clerk_user_id: DEMO_CLEANER, status: 'active', invite_accepted_at: `${addDays(today, -400)}T09:00:00Z` },
    { name: 'Karim', phone: '+33639980002', clerk_user_id: 'demo-cleaner-2', status: 'active', invite_accepted_at: `${addDays(today, -200)}T09:00:00Z`,
      credit_paid: 12, credit_used: 7, credit_as_of: addDays(today, -1) },
    { name: 'Julie', phone: '+33639980003', status: 'invited', invite_token: 'de30de30de30000000000000000a11ce', invite_method: 'whatsapp', invite_sent_at: `${addDays(today, -1)}T09:00:00Z` },
  ];
  const [maria, karim, julie] = cleaners.map((c) => insert('cleaner', { language: 'fr', owner_id: DEMO_OWNER, email: `${String(c.name).toLowerCase()}@example.com`, ...c }));
  for (const [home, cleaner, role] of [[0, maria, 'primary'], [1, maria, 'primary'], [2, karim, 'primary'], [1, karim, 'backup'], [2, julie, 'backup']] as const) {
    insert('property_cleaner', { property_id: homes[home], cleaner_id: cleaner, role });
  }

  // Connections and settings
  await call('POST', '/settings/smoobu-key', { key: 'demo' });
  await call('POST', '/settings/pricelabs-key', { key: 'demo' });
  await call('PUT', '/cleaning/settings', { mode: 'live', ownerPhone: '+33639980000' });
  for (const t of TEMPLATES) await call('PUT', `/messaging/templates/${t.key}`, t);
  await call('PUT', '/messaging/placeholders', { values: Object.entries(PLACEHOLDERS).flatMap(([apartment, [door, wifi, parking]]) => (
    ['fr', 'en'].flatMap((lang) => [['k_door', door], ['k_wifi', wifi], ['k_parking', parking], ['k_address', HOMES.find((h) => h.apartment === Number(apartment))!.address]]
      .map(([key, value]) => ({ apartment_id: Number(apartment), key, lang, value }))))) });
  await call('PUT', '/messaging/settings', { mode: 'live', liveChannels: ['Airbnb', 'Booking.com', 'Direct booking'] });

  await call('PUT', '/assistant/config', { provider: 'anthropic', model: 'demo', key: 'demo' });

  // Bookings: read from the pretend Smoobu like the first sync of a new host
  for (const id of homes) await call('POST', `/properties/${id}/sync`);

  cleanings(insert, stays, homes, [maria, maria, karim], today);
  // Free texts of the demo, in the language the visitor reads the app in.
  const fr = globalThis.localStorage?.getItem('kozy_lang') === 'fr';
  for (const [i, id] of homes.entries()) {
    const { steps } = await call('GET', `/checklist/${id}`);
    // Past cleanings were done step by step, with their photos (one drawing per photo step, shared between them).
    const photos = new Map<number, number>(steps.filter((s: any) => s.needsPhoto)
      .map((s: any) => [s.id, insert('cleaning_photo', { property_id: id, mime: 'image/svg+xml', data: drawing(s.label) })]));
    const done = db.exec("SELECT id, finished_at FROM cleaning_task WHERE property_id = ? AND status = 'done' ORDER BY date DESC", [id])[0].values;
    db.run('BEGIN');
    for (const [task, at] of done) {
      for (const s of steps) insert('task_step', { task_id: task, step_id: s.id, done_at: at, photo_id: photos.get(s.id) ?? null });
    }
    db.run('COMMIT');
    const last = done[0];
    if (i === 0) insert('cleaning_report', { property_id: id, task_id: last[0], cleaner_id: maria, type: 'broken', what: fr ? 'Lampe du salon' : 'Living-room lamp', note: fr ? 'L’ampoule a grillé, il n’y en a plus en réserve.' : 'The bulb has blown and there is no spare left.', status: 'open' });
    if (i === 1) insert('cleaning_report', { property_id: id, task_id: last[0], cleaner_id: maria, type: 'missing', what: fr ? '2 serviettes de bain' : '2 bath towels', note: null, status: 'open' });
  }
  await call('PUT', `/visit/stock/${homes[0]}`, { item: 'Café et thé', level: 'low' }, DEMO_CLEANER);
  await call('PUT', `/visit/stock/${homes[1]}`, { item: 'Papier toilette', level: 'out' }, DEMO_CLEANER);
  insert('shopping_request', { property_id: homes[0], cleaner_id: maria, items: fr ? 'Éponges, sacs poubelle' : 'Sponges, bin bags', status: 'pending' });
  insert('shopping_request', { property_id: homes[1], cleaner_id: maria, items: fr ? 'Gel douche' : 'Shower gel', status: 'resolved' });

  await talks(insert, stays, today, call);
  await call('POST', '/cleaning/run', { sendNow: true }); // the coming cleanings, and each cleaner's planning
  await call('POST', '/messaging/run-mine');
}

/** Stands in for the cleaner's phone photo: a small drawing of what the step shows. */
function drawing(label: string): string {
  const shapes: [RegExp, string][] = [
    [/Lit/, '<rect x="60" y="130" width="280" height="90" rx="12" fill="#fff"/><rect x="60" y="90" width="24" height="160" fill="#8a6d55"/><rect x="96" y="112" width="80" height="34" rx="10" fill="#dbe7f3"/><rect x="190" y="130" width="150" height="90" fill="#7f9fbf"/>'],
    [/Douche/, '<rect x="90" y="170" width="220" height="60" rx="28" fill="#fff"/><path d="M200 170V100h50" stroke="#7d8a94" stroke-width="12" fill="none"/><circle cx="256" cy="132" r="7" fill="#7fb6d9"/>'],
    [/Plan de travail/, '<rect x="30" y="150" width="340" height="30" fill="#8a6d55"/><rect x="60" y="180" width="280" height="90" fill="#fff"/><circle cx="140" cy="140" r="26" fill="#3f4448"/><circle cx="240" cy="140" r="26" fill="#3f4448"/>'],
    [/Canapé/, '<rect x="70" y="110" width="260" height="80" rx="22" fill="#6f8f7a"/><rect x="50" y="165" width="300" height="70" rx="20" fill="#7fa58c"/><rect x="100" y="135" width="70" height="55" rx="12" fill="#e9c46a"/>'],
    [/Clés/, '<circle cx="150" cy="150" r="44" fill="none" stroke="#c99a2e" stroke-width="18"/><path d="M192 150h120v36m-44-36v28" stroke="#c99a2e" stroke-width="18" fill="none"/>'],
  ];
  const shape = shapes.find(([about]) => about.test(label))?.[1] ?? '';
  return btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300"><rect width="400" height="300" fill="#e8e2d8"/><rect y="230" width="400" height="70" fill="#cbbfae"/>${shape}</svg>`);
}

type Insert = (table: string, row: Record<string, SqlValue>) => number;

/** The last six months of cleanings, one per departure, paid up to last month, three days after. */
function cleanings(insert: Insert, stays: Reservation[], homes: number[], cleaners: number[], today: string) {
  for (const r of stays) {
    if (r.departure >= today || daysBetween(r.departure, today) > 180) continue;
    const h = HOMES.findIndex((x) => x.apartment === r.apartment.id);
    const sunday = new Date(`${r.departure}T12:00:00Z`).getUTCDay() === 0;
    const rate = sunday ? HOMES[h].sunday : HOMES[h].cleaning;
    const minute = String(Math.floor(chance('minute', r.id) * 60)).padStart(2, '0');
    const task = insert('cleaning_task', {
      property_id: homes[h], date: r.departure, status: 'done', assigned_to: cleaners[h], rate, booking_ref: String(r.id), start_time: '11:00',
      started_at: `${r.departure} 09:${minute}:00`, finished_at: `${r.departure} 11:${minute}:00`,
    });
    const payday = addDays(r.departure, 3);
    const paid = r.departure.slice(0, 7) < today.slice(0, 7) && payday < today;
    insert('payment', { cleaner_id: cleaners[h], task_id: task, amount: rate, paid: paid ? 1 : 0, paid_at: paid ? `${payday} 09:00:00` : null });
  }
}

/** Guests who wrote, after the message Kozy sent them by itself. */
async function talks(insert: Insert, stays: Reservation[], today: string, call: Call) {
  const near = stays.filter((r) => r.type === 'reservation' && !r['is-blocked-booking'] && r.departure >= today).slice(0, TALKS.length + 3);
  for (const [i, r] of near.entries()) {
    const { body, lang } = await call('POST', `/messaging/reply/${r.id}`, { key: 'confirmation' });
    const at = `${r['created-at']}:00`;
    addMessage(r.id, 'host', body, at);
    insert('message_log', { user_id: DEMO_OWNER, smoobu_booking_id: r.id, template_key: 'confirmation', mode: 'live', status: 'sent', channel: r.channel.name,
      apartment_id: r.apartment.id, guest_name: r['guest-name'], lang, send_at: at, body, created_at: at });
    (TALKS[i] || []).forEach(([who, fr, en], n) => addMessage(r.id, who, lang === 'fr' ? fr : en, talkTime(i, n)));
  }
}

/** Yesterday, later for each message, so that the list has an order. */
const talkTime = (talk: number, message: number) => daysAgo(1, `${String(18 - talk * 2).padStart(2, '0')}:${String(message * 7 + 5).padStart(2, '0')}:00`);
