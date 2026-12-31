# Leaving Smoobu: review and choice of partner (2026-12-30)

**Goal (owner, 2026-12-30):** free tools that we control.
**Status: we stay on Smoobu until we find a really free solution (owner, 2026-12-31).** None exists today. The cheapest one that
works, Beds24, saves about 20 euros a month: not worth the move.
**Question:** can Kozy replace Smoobu, and how do we prove Airbnb and Booking.com sync before relying on it?

## Decision: Smoobu stays until something is really free

**Why Smoobu stays.** Its API already covers almost all the daily work, and Kozy is built on it. Read in its documentation [16] on 2026-12-31:

| | Smoobu API | Nobeds API, per its documentation [17] |
|---|---|---|
| Bookings | Read, add, edit, cancel | Read, add, cancel |
| Prices, minimum stay | Read and change | Read and change |
| Block or free dates | Yes, with a "blocked" booking | Yes |
| Guest messages | Read and send | Read and send |
| Extra charges on a booking | Read and change | Not listed |
| Guest list, online check-in | Read guests; read and send check-in | Not listed |
| Home details | Read only | Read only |
| Guest reviews | **No** | Read only |
| Cleaning tasks, accounting | No: Kozy has its own cleaning and payments | Read only |
| Alerts to Kozy (webhooks) | Yes | Yes |

**What the Smoobu API cannot do:** change the dates or the home of a booking, edit a listing (photos, texts, house rules), read or
answer reviews, create automatic messages (Kozy has its own), set a maximum stay. Use the Airbnb and Booking.com sites for listings,
reviews and date changes. Also cancel a channel's booking there: the documentation does not say that a cancellation made in
Smoobu reaches the channel.

**What "really free" means.** Reopen this only for a solution that passes all of these:

1. 0 euros a month for 2 homes, for real rentals and not only for tests, with **API access included**.
2. A live connection to both Airbnb and Booking.com, not iCal.
3. Kozy can read bookings, change prices and minimum stays, block dates, and read and send messages.
4. Those changes are proven on a test home first, before any real listing is connected.

**Closest so far, and what is missing:**

- **Nobeds:** has a free plan, but its API is sold at 99 euros a month, and its pages disagree on whether the free plan includes MCP
  access. Tried on 2026-12-31: reading the public demo works; creating a test home failed twice (error 500), so changes were never tested.
- **Repull:** real homes on the free plan can be blocked until paid [15].
- **Hospitable Essentials:** free, but no API [11].

## Review of what was planned

There was no migration plan. [PLAN.md](PLAN.md) (Strategy) and [GOAL-01](goals/GOAL-01-reservations-smoobu.md) both say
that Smoobu stays, because Airbnb and Booking.com are not open to a small developer.

- **Still true:** Kozy cannot connect to either channel directly. Airbnb is reported closed to new API partners [1], and
  Booking.com is reported to have paused new ones [2]. Both come from third parties, not from the channels.
- **Not true:** "Smoobu is the only programmatic way in". Other approved partners sell their connection as an API.
- **So the choice is** which partner sits between Kozy and the channels, not whether there is one.

The open items of PLAN Phase 1 (webhooks, full booking record) are needed for a migration too.

## What Smoobu does that Kozy does not

| Job | Kozy today |
|---|---|
| Close the dates on Booking.com when Airbnb sells them, and the reverse | **Nothing.** Smoobu does it alone. This is the double-booking risk |
| Receive bookings, changes and cancellations | Reads Smoobu about once an hour; cleanings and messages every 10 min |
| Send prices and minimum stays | Sends to Smoobu, then reads back to check |
| Guest messages | Read and sent through Smoobu |
| Add a booking, block dates | Smoobu checks and stores first, Kozy copies |

### Problems in the code to solve first

1. **iCal cannot be the replacement, nor the fallback.** Run on 2026-12-30 with a local feed:
   - a cancelled booking stays in Kozy for ever: nothing removes an event that left the feed;
   - "CLOSED - Not available" becomes a guest with that name, and a cleaning is created for it;
   - with the server on Paris time, every date is one day early (correct on UTC).

   Kozy also has no outgoing feed, so it cannot close dates on a channel. iCal carries no price and no
   messages, and it is slow: Airbnb reads other calendars every 3 hours [3], Booking.com about 3 times a day according to
   hosts [8].
2. **Removing the Smoobu key switches the Sync button to iCal without a word** (`unified-sync.ts`). Those rows have no
   `reference_id`, so stays already in the table would be added a second time.
3. **Guests could get messages twice.** The log of sent messages uses Smoobu's booking number (`message_log.smoobu_booking_id`).
   With new numbers, Kozy believes nothing was sent: any message sent in the last 6 hours can go again, and
   confirmations go to everyone if the new partner gives the import date as booking date.
4. **Cleanings would be rebuilt.** They use the same number (`cleaning_task.booking_ref`): every future one not done would be
   deleted and created again. One already started is lost, and cleaners get their planning again for no reason.
5. **Stays more than 12 months ahead are not read** by the regular sync (`fetchSmoobuBookings`). They matter on moving day.
6. **Smoobu is called from about ten places.** There is no single point where another partner can be plugged in.

## The possible partners

Prices were read on the sellers' own pages on 2026-12-30, for our 2 homes. Smoobu's comes from reviews, which disagree.

**Free and fully ours does not exist for a live connection.** The channels only talk to partners they approved. The free
open-source tools found (Innkeep, RentTools.io) use iCal, like Kozy [9]. What we can own is everything else: calendar,
rules, prices, messages, history. The partner is then only a pipe, and can be changed.

| | Cost, 2 homes | Kozy can connect to it | Verdict |
|---|---|---|---|
| Smoobu | About 44 to 47 euros a month: check the invoice | Already done | **Stays, until something is really free** |
| **Beds24** | **About 23.50 euros a month**: 14.90 + 3 per home + 0.65 per link [7] | Yes, on every account: bookings, calendar, prices, messages, webhooks [14] | Best paid one, but the saving is too small |
| Repull | Free up to 3 listings [10], but real homes on Free can be blocked until paid [15]. Then $99 a month | Yes: made for this | Only with a written yes |
| iCal in Kozy | Free, fully ours | Already in it, to be repaired | Emergency backup only: hours late, no prices, no messages |
| Hospitable Essentials | Free, no limit on homes | **No**: the API needs a paid plan [11] | Another Smoobu, without Kozy |
| Zugrow Solo | Free for 1 home, by invitation [12] | No API found | Too small |
| Nobeds | Free, or 15 euros a month | API at 99 euros a month [13]; free access not proven | Not proven |
| Channex | About $131 a month, test server free [4] | Yes, after their certification | Dear for 2 homes |

**Recommendation:** keep Smoobu. Look again when a solution seems to pass the four conditions above.

**The limit to accept:** Booking.com can be tested without risk on a test hotel (Channex provides some [5]). Airbnb cannot: it has no test listings and fake ones can
get the account blocked [6], so the last proof always needs one real listing.

## Plan

Steps, moving day, test list and the decision to take: [REPULL-PLAN.md](REPULL-PLAN.md).

## Sources

Read on 2026-12-30. Pages 4, 10, 14 and 15, and the prices of 7, 12 and 13, were opened; the others were read through search summaries.

1. [Hospitable: Airbnb partnerships](https://hospitable.com/airbnb-partnerships)
2. [Supergood: Booking.com API report](https://supergood.ai/api-report-card/booking-com)
3. [Guesty](https://www.guesty.com/blog/booking-airbnb-sync/) and [Hostfully](https://www.hostfully.com/blog/sync-booking-com-airbnb-calendars/) on iCal sync, [Airbnb help](https://www.airbnb.com/help/article/99)
4. [Channex pricing](https://channex.io/pricing)
5. [Channex: Booking.com test account](https://docs.channex.io/guides/test-account-for-booking.com)
6. [Channex: Airbnb test accounts](https://docs.channex.io/guides/test-accounts-for-airbnb)
7. [Beds24 pricing](https://beds24.com/pricing.html)
8. [Booking.com partner community](https://partner.booking.com/en-gb/community/tips-tricks-more/cannot-sync-airbnb-calendar)
9. [Innkeep](https://github.com/jetaix/Innkeep), [RentTools.io](https://github.com/mrjvb/RentTools.io)
10. [Repull pricing](https://repull.dev/pricing), [Repull for operators](https://repull.dev/for/operators)
11. [Hospitable: API access](https://help.hospitable.com/en/articles/8609392-accessing-the-public-api-with-a-personal-access-token-pat), [Essentials plan](https://help.hospitable.com/en/articles/14124143-essentials-plan-overview)
12. [Zugrow](https://zugrow.com/free-channel-manager)
13. [Nobeds free version](https://nobeds.com/help/free-version-limitations/), [prices](https://nobeds.com/prices/)
14. [Beds24 API](https://wiki.beds24.com/index.php/Category:API_V2), [channel manager](https://beds24.com/channel-manager.html)
15. [Repull: billing_required](https://repull.dev/docs/errors/billing_required)
16. [Smoobu API](https://docs.smoobu.com/), read on 2026-12-31
17. [Nobeds API](https://nobeds.com/api/openapi.json), read on 2026-12-31
