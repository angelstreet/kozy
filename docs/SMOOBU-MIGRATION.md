# Leaving Smoobu: review and choice of partner (2026-12-30)

**Goal (owner, 2026-12-30):** free tools that we control.
**Status:** proposed. Nothing here is approved or started.
**Question:** can Kozy replace Smoobu, and how do we prove Airbnb and Booking.com sync before relying on it?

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

Prices and terms come from search results, mostly the sellers' own pages: confirm before relying on them.

**Free and fully ours does not exist for a live connection.** The channels only talk to partners they approved. The free
open-source tools found (Innkeep, RentTools.io) use iCal, like Kozy [9]. What we can own is everything else: calendar,
rules, prices, messages, history. The partner is then only a pipe, and can be changed.

| | Cost, 3 homes | Kozy can connect to it | Verdict |
|---|---|---|---|
| **Repull** | **Free up to 3 listings** and 1,000 calls a month [10], then $1 per 1,000 | Yes: made for this. Airbnb and Booking.com, bookings, prices, messages | **Try first** |
| iCal in Kozy | Free, fully ours | Already in it, to be repaired | Emergency backup only: hours late, no prices, no messages |
| Hospitable Essentials | Free, no limit on homes | **No**: the API needs a paid plan [11] | Another Smoobu, without Kozy |
| Zugrow Solo | Free for 1 home [12] | No API found | Too small |
| Nobeds | Free plan, limits unclear | API at 99 euros a month [13] | No |
| Beds24 | Roughly $15 to $60 a month [7] | Yes | Cheap paid backup |
| Channex | About $131.50 a month, test server free [4] | Yes, after their certification | Best for testing, dear for 3 homes |

**Recommendation:** Kozy in control, Repull as a replaceable pipe, Channex's free test server for the dangerous tests.

**The limit to accept:** Booking.com can be tested without risk on a test hotel (Channex provides some [5]). Airbnb cannot: it has no test listings and fake ones can
get the account blocked [6], so the last proof always needs one real listing.

## Plan

Steps, moving day, test list and questions for Repull: [REPULL-PLAN.md](REPULL-PLAN.md).

## Sources

Read through search summaries on 2026-12-30: the pages themselves could not be opened from the work environment.

1. [Hospitable: Airbnb partnerships](https://hospitable.com/airbnb-partnerships)
2. [Supergood: Booking.com API report](https://supergood.ai/api-report-card/booking-com)
3. [Guesty](https://www.guesty.com/blog/booking-airbnb-sync/) and [Hostfully](https://www.hostfully.com/blog/sync-booking-com-airbnb-calendars/) on iCal sync, [Airbnb help](https://www.airbnb.com/help/article/99)
4. [Channex pricing](https://channex.io/pricing)
5. [Channex: Booking.com test account](https://docs.channex.io/guides/test-account-for-booking.com)
6. [Channex: Airbnb test accounts](https://docs.channex.io/guides/test-accounts-for-airbnb)
7. [RoomMaster: Beds24 pricing](https://www.roommaster.com/blog/beds24-pricing) and other reviews, which disagree
8. [Booking.com partner community](https://partner.booking.com/en-gb/community/tips-tricks-more/cannot-sync-airbnb-calendar)
9. [Innkeep](https://github.com/jetaix/Innkeep), [RentTools.io](https://github.com/mrjvb/RentTools.io)
10. [Repull pricing](https://repull.dev/pricing), [Repull for operators](https://repull.dev/for/operators)
11. [Hospitable: API access](https://help.hospitable.com/en/articles/8609392-accessing-the-public-api-with-a-personal-access-token-pat), [Essentials plan](https://help.hospitable.com/en/articles/14124143-essentials-plan-overview)
12. [Zugrow](https://zugrow.com/free-channel-manager)
13. [Nobeds free version](https://nobeds.com/help/free-version-limitations/), [prices](https://nobeds.com/prices/)
