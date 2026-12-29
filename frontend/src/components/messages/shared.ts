import { Car, MapPin, MessageSquare, ShoppingBag, type LucideIcon } from 'lucide-react';
import { TEMPLATE_LABELS } from '@/pages/owner/Dashboard';

export interface Template { key: string; anchor: 'booking' | 'arrival' | 'departure' | 'manual'; offsetDays: number; sendTime: string | null; active: boolean }
export type Outcome = 'sent' | 'failed' | 'unknown';
/** What the owner confirms: exactly this text goes to this guest. */
export interface OutgoingMessage { bookingId: number; guestName: string; channel: string; text: string; subject?: string | null; templateKey?: string }
export interface SendProblem { outcome: 'failed' | 'unknown'; text: string }

export const REPLY_ICONS: Record<string, LucideIcon> = { reply_parking: Car, reply_linen: MessageSquare, reply_address: MapPin, reply_shops: ShoppingBag };
const REPLY_LABELS: Record<string, [string, string]> = {
  reply_parking: ['Parking', 'Parking'],
  reply_linen: ['Linen and towels', 'Linge et serviettes'],
  reply_address: ['Address and transport', 'Adresse et transports'],
  reply_shops: ['Shops nearby', 'Commerces'],
  manual: ['Your reply', 'Votre réponse'],
};

/** Sent replies are logged as "<key>:<request id>". */
export function templateLabel(logKey: string, fr: boolean): string {
  const key = logKey.split(':')[0];
  return (TEMPLATE_LABELS[key] || REPLY_LABELS[key] || [key, key])[fr ? 1 : 0];
}

export const channelLabel = (channel: string, fr: boolean) => (channel === 'Direct booking' ? (fr ? 'Direct (e-mail)' : 'Direct (email)') : channel || 'Smoobu');

const ERRORS: Record<string, [string, string]> = {
  smoobu_not_connected: ['Smoobu is not connected. Add your key in More.', 'Smoobu n’est pas connecté. Ajoutez votre clé dans Plus.'],
  smoobu_auth: ['Smoobu refused your key. Check it in More.', 'Smoobu a refusé votre clé. Vérifiez-la dans Plus.'],
  smoobu_rate_limit: ['Too many requests to Smoobu. Wait a minute, then try again.', 'Trop de demandes à Smoobu. Attendez une minute, puis réessayez.'],
  smoobu_unavailable: ['Smoobu is not answering. Try again in a few minutes.', 'Smoobu ne répond pas. Réessayez dans quelques minutes.'],
  booking_not_found: ['Booking not found in your Smoobu account. Sync in More, then try again.', 'Réservation introuvable dans votre compte Smoobu. Synchronisez dans Plus, puis réessayez.'],
  booking_not_smoobu: ['This booking is not from Smoobu. Write to the guest on the booking site.', 'Cette réservation ne vient pas de Smoobu. Écrivez au voyageur sur le site de réservation.'],
  empty_text: ['Write a message first.', 'Écrivez d’abord un message.'],
  text_too_long: ['This message is too long. Shorten it.', 'Ce message est trop long. Raccourcissez-le.'],
};

export function errorText(code: string | undefined, fr: boolean): string {
  return (ERRORS[code || ''] || ['Something went wrong. Try again.', 'Une erreur est survenue. Réessayez.'])[fr ? 1 : 0];
}

/** Why Smoobu did not take the message, from the logged "<status> <detail>". */
export function sendErrorText(error: string | null, fr: boolean): string {
  const status = Number(error?.slice(0, 3));
  const why = status === 401 || status === 403 ? errorText('smoobu_auth', fr)
    : status === 429 ? errorText('smoobu_rate_limit', fr)
      : (fr ? 'Smoobu a refusé le message. Modifiez-le, puis réessayez.' : 'Smoobu refused the message. Edit it, then try again.');
  return `${fr ? 'Non envoyé.' : 'Not sent.'} ${why}`;
}

/** Smoobu 'YYYY-MM-DD HH:MM:SS' (its zone is not documented): time today, otherwise the day. */
export function shortWhen(at: string | null, fr: boolean): string {
  if (!at) return '';
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const date = at.slice(0, 10);
  if (date === today) return at.slice(11, 16);
  const days = (Date.parse(today) - Date.parse(date)) / 86400000;
  return new Date(`${date}T12:00:00`).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', days > 0 && days < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' });
}
