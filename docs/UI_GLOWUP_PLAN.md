# UI plan: Kozy next to Smoobu and Airbnb (phone first)

Review of 29 December 2026, on a local copy with invented bookings at 390 x 844. Feeds
[GOAL-06](goals/GOAL-06-interface.md). Nothing here is built yet. New screens wait for the owner's
approval of the mockups.

## Verdict

Not at the same level yet. Kozy is clear on a phone and has strong cleaning tools. It cannot do
four daily host jobs: read and answer a guest, add a booking, block dates, change a price.

| Job | Kozy | Smoobu app | Airbnb app |
|---|---|---|---|
| See the calendar | Yes | Yes | Yes |
| Open a booking | Partly: the card shows made-up values | Yes | Yes |
| Read and answer guests | No: only automatic messages and quick replies | Yes | Yes |
| Block dates | No | Yes | Yes |
| Change prices | No | Not confirmed | Yes |
| Automatic messages | Yes | Yes | Yes |
| Cleaning team | Yes: checklists, photos, reports, stock | Not checked | Not checked |

Smoobu and Airbnb columns come from their public help pages, not from using the apps.

## Step 1: easy wins (data already in the app)

Bugs first. All four were seen on screen and traced in the code.

**The calendar keeps its old style** (owner, 29 December 2026). The grid, the timeline, the look and
colours of the bars, the calendar/timeline toggle and the span picker stay. Only the bugs below are
fixed; the calendar mockup is not followed.

| # | Change | Where | Done when |
|---|---|---|---|
| 1 | The booking card always shows 5 guests, 16:00, 12:00 and 730.41, and its two buttons do nothing. Use the real booking; keep both buttons: View more opens the full reservation, Edit booking opens the form of step 3. | `BookingCard.tsx`, opened from the calendar and Today | Two different bookings show their own guests, times and price |
| 2 | Results multiplies nights by the property's `rate`, which is the **cleaning** rate. Use the booking `price`. | `Analytics.tsx`, `rateMap` | The month total matches Today |
| 3 | Timeline day names are one day ahead: a Monday-first list is read with `getDay()`, which starts on Sunday. | `Calendar.tsx`, `mondayIndex` | 29 December 2026 reads Tuesday |
| 4 | "Direct booking" contains "booking", so direct stays and owner blocks look like Booking.com. Check `direct` first; show blocks in hatched grey, everything else in its old colour. | `bookingActivityUtils.ts`, `normalizeSource` | Four distinct looks: Airbnb, Booking.com, direct, blocked |
| 5 | Arrivals and departures on Today cannot be tapped. Open the booking card. | `Dashboard.tsx`, `EventRow` | One tap from Today to a booking |
| 6 | Today says nothing about cleaning. Show progress and open reports from `/api/cleaning/activity`. | `Dashboard.tsx` | An open report shows on Today |
| 7 | Today button always visible; fix the dark number on today's green circle. The bars keep their old look, so their white names stay at 2.0 to 2.6 contrast (4.5 is the usual minimum). | `Calendar.tsx` | Today is one tap away; its number is readable, light and dark |
| 8 | Finish the French text (More, Results, property form), drop "Structured like Airbnb", hide the empty Quality tab, replace the 1 x 1 app icon. | `More.tsx`, `Analytics.tsx`, `EditProperty.tsx`, `public/` | No English left in French mode; icon correct on the home screen |

Item 2 changes a money figure, so it ships alone with a test and a review.

## Step 2: inbox

Messages has two tabs: Guests (conversations, unanswered first, plus quick replies) and Automatic
(everything on the page today).
Needs a new read route for the guest thread (Smoobu messages API) and a send route. Every send shows
the exact text first. See PLAN Phase 2.

## Step 3: bookings and blocked dates

Edit booking opens a form (times, guests, phone, note), shows old and new values, then updates Smoobu.
Bookings from a calendar link (iCal) cannot be edited. Built: "Add" on the calendar
adds a direct booking or blocks dates, after a confirmation with the property, dates and price. Smoobu is
asked first if the nights are free. The card of a block has "Free these dates". See PLAN Phase 3.

## Step 4: prices

Built: tap a day (or "Add", then Price) to see and change the price and minimum stay of one or more nights.
Open: who sets prices where PriceLabs still pushes them. It may replace a price set in Kozy at its next
push, and the confirmation says so. See PLAN Phase 4.

## Light theme (owner, 29 December 2026)

The light theme is white, not beige: page `#FFFFFF` (now `#F6F5F2`), lines `#E3E5E8`. Dark stays as is.
Change `--page` and `--line` in `frontend/src/index.css`, `background_color` in `vite.config.ts` and
`theme-color` in `index.html`. `bg-page` also marks hover and switch backgrounds, which would vanish
on white: give those a light grey of their own.

## Booking card (owner, 29 December 2026)

It opens as a pop-up in the middle of the screen, as today, not as a sheet at the bottom.

## Nothing lost (owner, 29 December 2026)

No change ships if it drops a row below. Tick each row in light and dark, at 390 and 1280 px.

| Screen | Must stay | Change |
|---|---|---|
| Today | Occupancy, month revenue, arrivals in 7 days | Same |
| Today | Arrivals, departures, upcoming when the day is empty | Rows open the booking |
| Today | Automatic messages card (mode, next message), property status | Same |
| Calendar | Previous, next, back to today | Today button always visible |
| Calendar | By-property timeline: 1 week, 2 weeks, 1 month | Same; the phone keeps 1 week, as before |
| Calendar | Calendar: 1 week, 3 weeks, 1 month, 3 months | Same; the phone has 1 week, 3 weeks and, new, 1 month |
| Calendar | Property filter; platform filter and search | Last two also on the phone |
| Calendar | Choices remembered after reload | Same |
| Booking card | Guests, nights, dates, times, payout, View more, Edit booking | Real values, working buttons |
| Messages | Off, Test, Live, and live channels | Automatic tab |
| Messages | Four template switches, coming up 7 days, log | Automatic tab |
| Messages | Quick replies: choose guest, choose reply, preview, send | Guests tab |
| Results | Property and period filters, four tabs, three CSV exports | Same |
| More | Properties: add, and the menu with Edit, Disable or Enable, Delete | Same |
| More | Property form: address, times, rates, cleaning minutes, finances, calendar links, colour | Same |
| More | Cleaners: add, edit, delete, assign main and backup, invite | Same |
| More | Cleanings, reports, photos, shopping | Same |
| More | Checklist editor: rooms, steps, photos, stock | Also linked from More |
| More | Cleaner messages: mode, send now, packs, log | Same |
| More | Payments: all, unpaid, paid, mark paid | Has a page but no link today; add one |
| More | Smoobu key and secret, sync now | Same |
| Header | Language, light or dark, sign out | Same |

## Not reviewed

Cleaner screens, tablet and desktop widths of the app, and the live site.
