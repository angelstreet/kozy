# Leaving Smoobu: review and test plan (2026-12-30)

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

   Kozy also has no outgoing feed, so it cannot close dates on a channel. iCal carries no price, and refreshes take from
   30 minutes to 12 hours depending on the source [3].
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

Prices and terms come from search results, not from a quote: confirm before paying.

| | Smoobu (today) | Channex | Beds24 |
|---|---|---|---|
| What it is | Finished product with an API | Connection only, made for apps like Kozy | Finished product with an API |
| Safe place to test | None found | **Free staging server** [4] | None found |
| Test Booking.com | Real listing only | **Test hotels provided**, with bookings, changes and cancellations [5] | Real listing only |
| Test Airbnb | Real listing only | Real listing only: fake listings can get the account blocked [6] | Real listing only |
| Before going live | – | Pass their certification | – |
| Cost, 3 homes | Current plan | About $131.50 a month ($130 + $0.50 per home) [4] | Roughly $15 to $60 a month [7] |

**Recommendation:** build and test against Channex staging, which costs nothing, and decide on paying after step 3.
Channex fits if other owners will use Kozy, since $130 is shared. For three homes only, moving probably costs more
than it saves: stay on Smoobu, or look at Beds24.

**The limit to accept:** Booking.com can be fully tested without risk. Airbnb cannot: the last proof always needs
one real listing.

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

### Step 3: Channex staging (free, no real guest)
Run every row of the test list below: on a Booking.com test hotel, and with hand-made bookings for the Airbnb format.

**Passed when:** every row passes three times in a row. **Decision for the owner:** pay for Channex, or stay.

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

1. **Why leave Smoobu?** Cost, a missing feature, or Kozy for other owners. It decides between Channex and staying.
2. Approval of step 1. It is useful even if we stay on Smoobu.
3. A Channex staging account, when step 3 comes.
4. Which home goes first, and whether all Airbnb listings are on one account.

## Sources

Read through search summaries on 2026-12-30: the pages themselves could not be opened from the work environment.

1. [Hospitable: Airbnb partnerships](https://hospitable.com/airbnb-partnerships)
2. [Supergood: Booking.com API report](https://supergood.ai/api-report-card/booking-com)
3. [Guesty](https://www.guesty.com/blog/booking-airbnb-sync/) and [Hostfully](https://www.hostfully.com/blog/sync-booking-com-airbnb-calendars/) on iCal sync, [Beds24: Airbnb iCal](https://wiki.beds24.com/index.php/AirBnB.com)
4. [Channex pricing](https://channex.io/pricing)
5. [Channex: Booking.com test account](https://docs.channex.io/guides/test-account-for-booking.com)
6. [Channex: Airbnb test accounts](https://docs.channex.io/guides/test-accounts-for-airbnb)
7. [RoomMaster: Beds24 pricing](https://www.roommaster.com/blog/beds24-pricing) and other reviews, which disagree
8. [SiteMinder](https://help-classic.siteminder.com/en/articles/8842861-connect-airbnb-frequently-asked-questions) says several partners are possible, [Cloudbeds](https://myfrontdesk.cloudbeds.com/hc/en-us/articles/360007475294) asks for only one
9. [Smoobu: disconnect Airbnb](https://support.smoobu.com/hc/en-us/articles/360010014479), [Hospitable: disconnect another provider](https://help.hospitable.com/en/articles/16984524-disconnect-another-provider-before-connecting-hospitable)
