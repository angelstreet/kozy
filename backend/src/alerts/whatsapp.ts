import { emailTo } from './email.js';
import { pushTo, type Lang, type Note } from './push.js';

const PAGE = 'more#whatsapp';
const TEXTS = {
  logged_out: {
    fr: ['WhatsApp n’est plus lié', 'Les agents ne reçoivent plus de messages. Scannez à nouveau le code QR.'],
    en: ['WhatsApp is no longer linked', 'Cleaners get no messages. Scan the QR code again.'],
  },
  down: {
    fr: ['WhatsApp est coupé', 'Les messages attendent. Kozy essaie de se reconnecter.'],
    en: ['WhatsApp is cut off', 'Messages are waiting. Kozy keeps trying to reconnect.'],
  },
  back: {
    fr: ['WhatsApp remarche', 'Les messages en attente partent.'],
    en: ['WhatsApp works again', 'Waiting messages are going out.'],
  },
} as const;
export type LinkAlert = keyof typeof TEXTS;
export const isLinkAlert = (kind: unknown): kind is LinkAlert => typeof kind === 'string' && Object.hasOwn(TEXTS, kind);

/** Tells an owner about their WhatsApp link, on their devices and by email. Returns what got through. */
export async function alertLink(userId: string, kind: LinkAlert, appUrl: string) {
  const { fr, en } = TEXTS[kind];
  const note = (lang: Lang): Note => ({ title: TEXTS[kind][lang][0], body: TEXTS[kind][lang][1], page: PAGE });
  const [push, email] = await Promise.all([
    pushTo(userId, note).catch((e) => { console.error(`push failed: ${e.message}`); return 0; }),
    emailTo(userId, { subject: `Kozy : ${fr[0]}`, text: `${fr[0]}. ${fr[1]}\n\n${en[0]}. ${en[1]}\n\n${appUrl}/${PAGE}\n` }).then((r) => r === 'sent'),
  ]);
  return { push, email };
}
