# Moving from Smoobu to Repull: plan (2026-12-30)

**Status:** proposed. Nothing is approved, connected or built yet.
**Goal:** Kozy holds the calendar, prices, messages and history. Repull only carries them to Airbnb and Booking.com, and can be
replaced. Why Repull, and the other choices: [SMOOBU-MIGRATION.md](SMOOBU-MIGRATION.md).

Facts marked **[API]** were read in Repull's published API definition (`@repull/types` 0.2.120, on npm). They describe what it says it does:
nothing has been tried with a real account.

## What we know now

| Question | Answer |
|---|---|
| Is a home on both channels one listing or two? | **Probably one.** An Airbnb listing and a Booking.com room can be tied to the same Repull listing [API]. So 3 homes should fit the free plan. To confirm on the account page |
| Can it run next to Smoobu on Airbnb? | **Yes, reading only.** Repull has "read only" and "messaging" access, made to work beside another tool [API] |
| Can one Airbnb home move before the others? | **No.** Only one tool per Airbnb *account* can hold calendar and prices [API]. All homes of the account move the same day |
| And on Booking.com? | Home by home: each property chooses its own partner [API] |
| Is there a place to test? | A demo account with 3 made-up homes, **reading only**: every write is refused [API]. Writes need another test (step 3) |
| Past 1,000 calls a month? | $1 per 1,000, with a spending limit we set [API] |
| Can we send the same message twice by accident? | No, if each send carries its own key [API] |
| Can bookings be matched with Smoobu's? | Yes, by the channel's confirmation code: Kozy already keeps it (`booking.reference_id`) |

### Traps found
1. **Making a listing active can open the property for sale on Booking.com by itself** [API]. Kozy must close the nights first.
2. **Nights beyond about 12 months are not stored** by Repull's sync [API]. Unknown must never be read as free.
3. **A direct booking is accepted without checking the dates.** Kozy must check first.
4. **Airbnb removes links, emails and phone numbers from messages.** Repull says when it did [API]: Kozy must show it, since our arrival
   messages contain access details.
5. **Do not connect Smoobu itself to Repull.** That is offered, but writing to Smoobu is on by default [API]. Kozy compares both sides itself.
6. **Do not use their code library.** Its licence asks for a "Powered by Repull" notice and has its own terms, and it changes
   often. Kozy calls the API directly, as it does for Smoobu.
7. **Cleaner messages are live to the real numbers** since 2026-12-30. Any step that touches cleanings starts by pausing them.

## Cost

| Way to learn about new bookings | Calls a month | Cost |
|---|---|---|
| Repull tells Kozy (webhooks) + one full check a day | A few hundred | **Free**, if webhooks are in the free plan. Their site lists them under the $99 plan |
| Kozy asks every 10 minutes | About 4,300 | About $3.50 |
| Kozy asks every 5 minutes | About 8,600 | About $8 |

Reading messages adds calls. Kozy is built to work both ways. Limit to set on the account: $10 a month.

## Steps

Each step ends with a check, and the next one waits for it.

### Step 0: account and questions (owner, no risk)
Create the free account and connect **nothing**. Send this to hello@repull.dev:

> I run 3 homes, each on Airbnb and Booking.com, with my own open-source app. Before I connect them:
> 1. On the Free plan, do my 3 homes count as 3 listings, or 6?
> 2. Does Free allow real use, with calendar and price writes on both channels?
> 3. Are webhooks included in Free? If not, can I buy extra calls on Free?
> 4. Are you an approved Airbnb partner and Booking.com connectivity provider? Under which name do you appear in the Booking.com Extranet?
> 5. Does read-only Airbnb access leave my current channel manager (Smoobu) connected?
> 6. Can I use a Booking.com test property to try writes?
> 7. Where is guest data stored, and do you have a data processing agreement (GDPR)?

**Go on if** 1 is "3", 2 is yes, 4 is proven and 5 is yes. Otherwise stop: Smoobu stays, and step 1 is still useful.

### Step 1: free Kozy from Smoobu's numbers (code, still on Smoobu)
- One plug for any partner: homes, bookings, free nights, prices, messages. Smoobu is the first one behind it.
- Kozy's own booking number for sent messages, cleanings, and each home's codes and notes.
- Removing a key never switches to iCal by itself. Stays more than 12 months ahead are read too.

**Passed when:** all tests pass, and one week on Smoobu shows the same bookings, cleanings and messages as before.

### Step 2: read from Repull, next to Smoobu (14 days)
- Build the Repull reader against the demo account. The key is stored encrypted, one per owner.
- Connect Airbnb in **read only**. Booking.com stays on Smoobu, untouched.
- A page in Kozy compares both sides: missing booking, other dates, other price, other status, and how late each one arrived.
- Kozy sends nothing through Repull.

**Passed when:** 14 days without an unexplained difference on Airbnb, at least one new booking and one change or cancellation seen, and
Smoobu still connected.

### Step 3: write tests (no real guest)
- Kozy works out the free nights, sends them, then **reads them back**. Failed sends are tried again, and the owner is alerted after 10 minutes.
- Run the test list below on a Booking.com test property from Repull. If they have none: a copy of Repull's answers inside our
  tests, and the real check happens in step 4.

**Passed when:** every row passes three times in a row.

### Step 4: one home on Booking.com (14 days, first real step)
The quietest home, with no arrival for 7 days. To rule out a double booking, **the home is closed on Airbnb for the 14 days**: it stays on
Smoobu there, and only Booking.com sells it. Existing Airbnb stays are blocked on Booking.com by Kozy.

- Move Booking.com for this home with the moving-day list. The two other homes do not change.
- Try the way back to Smoobu once, on purpose, then return to Repull.

**Passed when:** 14 days without a difference, at least one ordinary booking received, prices and minimum stays right on Booking.com's own
page, and the way back worked. **Cost:** the Airbnb bookings this home may miss.

### Step 5: everything else, the same day
All homes on Airbnb, and the two others on Booking.com, on a quiet weekday morning with both screens open.

**Passed when:** 30 days without a difference. Only then cancel Smoobu.

**Shortest time:** 5 weeks of waiting in steps 1, 2 and 4, plus the 30 days at the end. Best done before spring: not in July or August,
when Gignac is full.

## Moving day

1. Pause guest messages, cleaner messages and price sending for the homes concerned.
2. Save the database, and every future Smoobu booking with its confirmation code.
3. Close all free nights on the channels concerned. From here nothing new can be booked.
4. **Booking.com:** choose Repull as connectivity provider in the Extranet. **Airbnb:** connect Repull again with full access.
5. Tie each Airbnb listing and Booking.com room to the same Repull listing. Check that the count is still 3.
6. Compare with the copy, booking by booking, by confirmation code. Nothing goes on while one is missing.
7. Send free nights, prices and minimum stays. Read them back, and check 10 dates by hand on each channel's page.
8. Open the nights. Messages stay in test mode for 48 hours, then go live.

**Go back to Smoobu** if a booking is missing, a night is wrongly open, or a channel has not confirmed after 30 minutes: close the nights,
connect Smoobu again, add the bookings received meanwhile, compare, open.

## Test list

| # | Test | Must be true |
|---|---|---|
| 1 | New Airbnb booking | In Kozy within 10 min; nights closed on Booking.com within 2 min |
| 2 | New Booking.com booking | Same, the other way |
| 3 | Two bookings for the same night, seconds apart | Both kept, owner alerted at once |
| 4 | Dates changed | Old nights open, new ones closed, cleaning moved, one message to the cleaner |
| 5 | Cancelled | Nights open on both, cleaning removed, guest messages stopped |
| 6 | Direct booking or block made in Kozy | Refused if the dates are taken; otherwise closed on both |
| 7 | Block removed | Open on both, unless a booking holds the nights |
| 8 | Price and minimum stay changed | Same value read back on both |
| 9 | Guest message in, reply out | Arrives once, in the right conversation; the owner sees it if Airbnb changed the text |
| 10 | Same notice twice, or in the wrong order | One booking, latest version |
| 11 | Kozy down for 1 hour | All missed bookings recovered |
| 12 | Repull down, refusing, or over its limit | Tried again, owner alerted within 10 min, Kozy never shows an unsure night as free |
| 13 | Import of existing stays | Same count, dates and prices; no message sent, no cleaning lost |
| 14 | Arrival today, stay across the clock change, stay 18 months ahead | Dates exact |
| 15 | Two owners | Neither sees the other's bookings |
| 16 | Listing made active | No night opens before Kozy has sent the calendar |

Row 1's 2 minutes depend on Repull closing the nights itself on the other channel. Measure it, do not assume it.

Rows 2, 4, 5, 7 and 8 run again on the real home in step 4, and rows 1 to 9 after step 5, looking at the channels' own pages.
No fake bookings on real listings: channels penalise them.

## Needed from the owner

1. Step 0: the account and the seven questions.
2. Approval of step 1.
3. Are all Airbnb listings on one account? Which home is the quietest?
