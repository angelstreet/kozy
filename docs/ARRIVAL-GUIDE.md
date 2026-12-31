# Arrival guide and guest messages (plan, 2026-12-31)

**Goal (owner):** guests get everything once, with pictures: welcome, check-in, wifi, parking, rules, linen and towels, check-out.
Written in one place instead of on both Airbnb and Booking.com.
**Status:** proposed. Nothing is built, sent or changed in Smoobu.

## Recommendation

**Use both: Kozy's automatic messages for the text, Smoobu's Guest Guide for the pictures.**

- Kozy sends short messages through Smoobu, the same for every channel. Each one ends with the link to the guide.
- The guide is a web page per booking, made by Smoobu. It holds the photos, videos and long explanations.
- **What the guest cannot do without stays in the message itself**: address, access, code, wifi, times. Booking.com can remove the link.

## Can Smoobu do it?

| Question | Answer | Certainty |
|---|---|---|
| Pictures in the guide? | Yes, photos and videos [1][2] | Smoobu says so |
| One text per home, shown at the right time? | Yes: each block has its homes and its display period [1] | Smoobu says so |
| Languages? | Over 40; opens in the guest's language [2]. How the translation is made: to check | Smoobu says so |
| Can Kozy get the link of each booking? | Yes: `guest-app-url` in the booking its API returns [3] | To see on a real booking |
| Can Kozy fill in the guide? | No API found: it is typed once in Smoobu | `docs/PLAN.md` says the same |
| Pictures inside a message sent by Kozy? | No file field found in the API, only subject and text [3] | To confirm with Smoobu |
| Pictures in Smoobu's own templates? | Not when the template includes Airbnb [4]. Not clear for Booking.com alone | Smoobu says so |
| Extra cost? | Not found | Look in the account |

Airbnb and Booking.com can each attach pictures to their own scheduled messages [5][6]. That keeps two copies to maintain, so it is only
the fallback.

### Risks with the link

- **Booking.com** replaces unknown links with "[Link removed]". The owner approves the domain once per home: Extranet > Property >
  Messaging preferences > Security settings [7]. Smoobu's pages disagree on the domain (`smoobu.com` or `login.smoobu.com`):
  use the one in a real link.
- **Airbnb** filters some links and its rules restrict links that leave the site [8]. No clear answer for a guide sent after booking.
  If it is hidden there, put the same photos in Airbnb's own arrival guide, which accepts them [9].
- The link stops working 30 days after check-out, and changes if the booking moves to another home [1].

## What the guest receives

| When | Message (short) | In the guide (pictures) |
|---|---|---|
| After booking | Welcome, dates, guests, what is provided: linen, towels | The home, what is provided, house rules |
| 3 days before | Arrival time, address, parking | Route, building door, parking space |
| Arrival day | Access, code, wifi | Key box, door, wifi, heating, appliances |
| Day before check-out | Time, keys, bins, linen | Where bins and linen go |
| After check-out | Thank you, review | Nothing |

- Codes appear in the guide only from arrival day. For direct bookings they also wait for the deposit
  ([booking sites](DIRECT-BOOKING-SITES.md)).
- Times are proposals: the real ones are the owner's templates in Kozy, not visible from the code.

## What Kozy already has

- Automatic messages in French and English, by booking, arrival or departure date, with Off / Test / Live and a choice of channels.
- Wifi, parking, codes and address per home and language, encrypted. A line whose value is empty disappears.
- A 7-day preview, a log, and quick replies for parking, linen and address.

**Missing**

1. The guide link in messages: `guest-app-url` is not read.
2. A screen to edit the texts and each home's details. Today the app only turns messages on and off; the texts go in through the API.
3. A warning when a home has no wifi, parking, linen or check-out details.

## Steps

Each code step is its own pull request, after the owner's go-ahead.

0. **Trial, no code (owner, in Smoobu).** Fill the guide for one home with 3 photos. Make a direct test booking with your own email address
   and open its link. Check: photos, translation, code hidden before arrival, price. Read `guest-app-url` for that booking.
   **If it fails, stop:** see "If Smoobu is not enough".
1. **Guide link in messages.** Add `{guide_link}`. Without a link, its line disappears. Tests on made-up bookings only.
2. **"Arrival info" page per home.** Wifi, parking, access, linen and towels, rules, check-out, in both languages, with what is missing.
   Codes stay hidden until the owner asks to see them.
3. **Message editor.** Text, time and a preview as the guest sees it, in the Automatic tab.
4. **Test week.** Fill the three homes, leave Kozy in Test mode, and the owner approves the texts.
5. **Go live, one channel at a time.** On the same day, switch off that channel's own scheduled messages, or guests get everything twice.
   Watch the first real booking on each channel: does the link arrive?

### Technical notes

- Step 1: `backend/src/smoobu-sync.ts` (type), `messaging/engine.ts` and `messaging/schedule.ts` (`render`), demo data in `frontend/src/demo/`.
- Steps 2 and 3, one job per file, texts in both `i18n` files:
  `frontend/src/components/arrival/` (components), `types.ts`, `constants.ts`, `actions.ts` (API calls), `useArrivalInfo.ts`.
- The placeholders route returns only key names today. A route that returns values must check the owner with `ownsProperty` and send
  `Cache-Control: no-store`.
- No new table: the details are already in `message_placeholder`. New keys, such as `k_linen` or `k_rules`, need no migration.
- The guide link gives access to private details: never on `/api/site/*`, and never in server logs.

## If Smoobu is not enough

Kozy makes its own guide page: `/guide/<secret link>` per booking, using the photo storage and page design of the booking websites.

- **For:** details typed once, code shown at the exact time, and it stays if we leave Smoobu ([Repull plan](REPULL-PLAN.md)).
- **Against:** a new public page holding door codes, so it needs an independent security review. Booking.com must approve its domain too.
- Steps 1 to 5 stay useful: only the address behind `{guide_link}` changes.

## Owner decisions

| Question | Proposed |
|---|---|
| Guide in Smoobu or in Kozy? | Smoobu first; Kozy only if the trial fails |
| First home for the trial | The villa: the most to explain |
| First live channel | Airbnb, as already planned |
| Linen and towels | To give for each home: provided or not, how many, beds made or not |

## Sources

Read on 2026-12-31 **from search summaries only**: these sites could not be opened from the work machine. Step 0 checks the points that matter.

1. Smoobu: [set up the guide](https://support.smoobu.com/hc/en-us/articles/360017241879-Set-up-your-digital-Guest-Guide), [send it](https://support.smoobu.com/hc/en-us/articles/360009250640-How-do-I-send-the-Guest-Guide-to-my-guests)
2. [Smoobu: Guest Guide](https://www.smoobu.com/en/guest-guide-for-vacation-rentals/)
3. [Smoobu API](https://docs.smoobu.com/)
4. [Smoobu: messages guide](https://www.smoobu.com/en/guides/smoobu-messages/)
5. [Airbnb: quick replies](https://www.airbnb.com/resources/hosting-homes/a/using-quick-replies-to-save-time-73)
6. [Booking.com: templates and automatic replies](https://partner.booking.com/en-us/help/reservations/contact-extranet/setting-templates-automatic-replies-and-message-notifications)
7. [Smoobu: Booking.com security settings](https://support.smoobu.com/hc/en-us/articles/18076664375698-Booking-com-Messaging-Security-Settings), [missing check-in link](https://support.smoobu.com/hc/en-us/articles/38213701028754-The-check-in-link-is-missing-from-your-messages)
8. [Airbnb: off-platform policy](https://www.airbnb.com/help/article/2799)
9. [Airbnb: check-in and check-out](https://www.airbnb.com/resources/hosting-homes/a/make-check-in-and-checkout-easy-662)
