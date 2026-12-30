# Leaving Smoobu: review and test plan (2026-12-30)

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
   hosts [10].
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
open-source tools found (Innkeep, RentTools.io) use iCal, like Kozy [11]. What we can own is everything else: calendar,
rules, prices, messages, history. The partner is then only a pipe, and can be changed.

| | Cost, 3 homes | Kozy can connect to it | Verdict |
|---|---|---|---|
| **Repull** | **Free up to 3 listings**, 1,000 calls a month, then $1 per 1,000 [12] | Yes: made for this. Airbnb and Booking.com, bookings, prices, messages | **Try first** |
| iCal in Kozy | Free, fully ours | Already in it, to be repaired | Emergency backup only: hours late, no prices, no messages |
| Hospitable Essentials | Free, no limit on homes | **No**: the API needs a paid plan [13] | Another Smoobu, without Kozy |
| Zugrow Solo | Free for 1 home [14] | No API found | Too small |
| Nobeds | Free plan, limits unclear | API at 99 euros a month [15] | No |
| Beds24 | Roughly $15 to $60 a month [7] | Yes | Cheap paid backup |
| Channex | About $131.50 a month, test server free [4] | Yes, after their certification | Best for testing, dear for 3 homes |

**Recommendation:** Kozy in control, Repull as a replaceable pipe, Channex's free test server for the dangerous tests.

### What must be confirmed with Repull before building on it
1. **Is a home on both Airbnb and Booking.com one listing or two?** Three homes on two channels could count as 6. The free plan
   stops at 3, and the next plan is $99 a month.
2. **Does the free plan allow sending** availability and prices, for real use and not only for trying?
3. **Instant notices (webhooks) seem to be in the paid plan only.** Without them Kozy has to ask. Every 10 minutes is about 4,300
   calls a month, so roughly $4 if extra calls can be bought on the free plan.
4. **Is it approved by the channels?** It says it works through an existing Airbnb partner connection and is a Booking.com
   connectivity partner [16]. Ask for proof, and look for its name in the Booking.com extranet.
5. **Will it last?** It is a small company, and no independent review was found. A free plan can end: this is why step 1 (one plug for any
   partner) and the way back come first.

**The limit to accept:** Booking.com can be fully tested without risk. Airbnb cannot: it has no test listings and fake ones can
get the account blocked [6], so the last proof always needs one real listing.

## Plan

Each step ends with a check. No step starts until the one before it has passed.

### Step 1: prepare Kozy, still on Smoobu
- One `ChannelProvider` interface (homes, bookings, availability, rates, messages), with Smoobu as its first version.
- Kozy's own booking number everywhere: message log, cleanings, notes and codes per home.
- Fix problems 2 and 5. Sync by iCal only when the owner asks for it.

**Passed when:** all tests pass, and a week on Smoobu shows no difference in bookings, cleanings or messages.

### Step 2: Kozy holds the calendar
- Kozy works out which nights are free, and sends the change to every channel within a minute of a booking.
- A queue with retries, and an alert to the owner when a channel has not confirmed.
- A full comparison every night: what Kozy believes against what the partner shows.

**Passed when:** run next to Smoobu, read only, Kozy's free nights equal Smoobu's for 14 days in a row.

### Step 3: test the pipe (free)
- **Test hotels, no real guest:** every row of the test list below, on Booking.com test hotels (Channex provides some [5]; Repull
  mentions them too [12]), and with hand-made bookings for the Airbnb format.
- **Real Airbnb, next to Smoobu:** Repull says it can connect in a messaging-only mode that leaves calendar and prices to the
  current tool [16]. Kozy then compares the real bookings from both sides for 14 days. Kozy sends nothing. Ask Repull and Smoobu
  first that this does not cut Smoobu's connection.
- For Booking.com, do not use Repull's mode that signs in with the extranet login: it means handing over the password.

**Passed when:** every row passes three times in a row and the 14 days show no missing booking. **Decision for the owner:** go on, or stay.

### Step 4: one real listing
- The quietest home, in a quiet period, with no arrival for 7 days. All messages in test mode.
- One Airbnb and one Booking.com booking made by someone we know, then changed, then cancelled. Fees and refund rules
  must be checked first, and the bookings must be real stays the owner agrees to: channels can penalise fake ones.
- The other homes stay on Smoobu.

**Passed when:** 14 days with no difference, and at least one ordinary guest booking on each channel.

**To confirm first:** whether one Airbnb account can be split between two partners. Sources disagree [8]. If not, all Airbnb
homes move the same day, and this step needs a listing on another host account.

### Step 5: move the other homes, one at a time
One per week, with the moving-day list. Smoobu stays paid for one month after the last one.

## Test list

| # | Test | Must be true |
|---|---|---|
| 1 | New Airbnb booking | In Kozy within 1 min; nights closed on Booking.com within 2 min |
| 2 | New Booking.com booking | Same, the other way |
| 3 | Two bookings for the same night, seconds apart | Both kept, owner alerted at once, nothing hidden |
| 4 | Dates changed | Old nights open, new nights closed, cleaning moved, one message to the cleaner |
| 5 | Cancelled | Nights open on both, cleaning removed, guest messages stopped |
| 6 | Direct booking or block made in Kozy | Closed on both channels |
| 7 | Block removed | Open on both channels |
| 8 | Price and minimum stay changed | Same value read back on both channels |
| 9 | Guest message in, reply out | Arrives once, in the right conversation |
| 10 | Same notice received twice, or in the wrong order | One booking, latest version |
| 11 | Kozy down for 1 hour | All missed bookings recovered, none lost |
| 12 | Partner down or refusing | Retried, owner alerted within 10 min |
| 13 | Import of existing stays | Same count, dates and prices as Smoobu; no message sent, no cleaning lost |
| 14 | Arrival today, stay across the clock change, stay 18 months ahead | Dates exact |
| 15 | Two owners | Neither sees the other's bookings |

Rows 1 to 15 run on staging. Rows 1, 2, 4, 5, 6, 8 and 9 run again on the real listing, looking at the channel's own page
and not only at Kozy. The times are targets to confirm on staging.

## Moving day, for each home

1. Turn off guest messages, cleaner messages and price sending for the home.
2. Save a copy of the database and of every future Smoobu booking, including those over 12 months away.
3. Close all free nights on both channels. From here no new booking can come in.
4. Disconnect Smoobu on both channels. Each accepts one partner at a time for a listing [9], so there is always a gap:
   closed nights are what make it safe.
5. Connect the new partner and import the future stays. Compare with the copy, booking by booking.
6. Send free nights, prices and minimum stays. Check 10 dates by hand on each channel's page.
7. Open the nights, then turn messages back on in test mode for 48 hours before going live.

**Go back to Smoobu** if a booking is missing, a night is wrongly open, or a channel does not confirm within 30 minutes.
Close the nights, connect Smoobu again, add bookings received meanwhile, compare, then open. Try this return
once on the real listing in step 4: an untested way back does not count.

## Needed from the owner

1. A free Repull account, and their written answers to the five points above.
2. Approval of step 1. It is useful even if we stay on Smoobu.
3. A free Channex staging account, when step 3 comes.
4. Which home goes first, and whether all Airbnb listings are on one account.

## Sources

Read through search summaries on 2026-12-30: the pages themselves could not be opened from the work environment.

1. [Hospitable: Airbnb partnerships](https://hospitable.com/airbnb-partnerships)
2. [Supergood: Booking.com API report](https://supergood.ai/api-report-card/booking-com)
3. [Guesty](https://www.guesty.com/blog/booking-airbnb-sync/) and [Hostfully](https://www.hostfully.com/blog/sync-booking-com-airbnb-calendars/) on iCal sync, [Airbnb help](https://www.airbnb.com/help/article/99)
4. [Channex pricing](https://channex.io/pricing)
5. [Channex: Booking.com test account](https://docs.channex.io/guides/test-account-for-booking.com)
6. [Channex: Airbnb test accounts](https://docs.channex.io/guides/test-accounts-for-airbnb)
7. [RoomMaster: Beds24 pricing](https://www.roommaster.com/blog/beds24-pricing) and other reviews, which disagree
8. [SiteMinder](https://help-classic.siteminder.com/en/articles/8842861-connect-airbnb-frequently-asked-questions) says several partners are possible, [Cloudbeds](https://myfrontdesk.cloudbeds.com/hc/en-us/articles/360007475294) asks for only one
9. [Smoobu: disconnect Airbnb](https://support.smoobu.com/hc/en-us/articles/360010014479), [Hospitable: disconnect another provider](https://help.hospitable.com/en/articles/16984524-disconnect-another-provider-before-connecting-hospitable)
10. [Booking.com partner community](https://partner.booking.com/en-gb/community/tips-tricks-more/cannot-sync-airbnb-calendar)
11. [Innkeep](https://github.com/jetaix/Innkeep), [RentTools.io](https://github.com/mrjvb/RentTools.io)
12. [Repull pricing](https://repull.dev/pricing), [Repull for operators](https://repull.dev/for/operators)
13. [Hospitable: API access](https://help.hospitable.com/en/articles/8609392-accessing-the-public-api-with-a-personal-access-token-pat), [Essentials plan](https://help.hospitable.com/en/articles/14124143-essentials-plan-overview)
14. [Zugrow](https://zugrow.com/free-channel-manager)
15. [Nobeds free version](https://nobeds.com/help/free-version-limitations/), [prices](https://nobeds.com/prices/)
16. [Repull: alongside your PMS](https://repull.dev/docs/alongside-your-pms), [connect](https://repull.dev/docs/connect), [Airbnb access](https://repull.dev/airbnb-api-access)
