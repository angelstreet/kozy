# Moving from Smoobu to Repull: plan (2026-12-30)

**Status:** proposed. Nothing is approved, connected or built yet.
**Goal:** Kozy holds the calendar, prices, messages and history. Repull only carries them to Airbnb and Booking.com, and can be
replaced. Why Repull, and the other choices: [SMOOBU-MIGRATION.md](SMOOBU-MIGRATION.md).

Facts marked **[API]** were read in Repull's published API definition (`@repull/types` 0.2.120, on npm). They describe what it says it does:
nothing has been tried with a real account. Facts marked **[S]** come from search summaries of Repull's own pages (sources at the end), as the site
could not be opened from the work environment.

## What we know now

| Question | Answer |
|---|---|
| Is a home on both channels one listing or two? | **One.** "A listing counts once, whatever channels it is on" [S1]. So 3 homes fit the free plan |
| Can it run next to Smoobu on Airbnb? | **Yes, reading only.** Repull has "read only" and "messaging" access, made to work beside another tool [API]. Their guide says nothing is disconnected or replaced [S2] |
| Can one Airbnb home move before the others? | **No.** Only one tool per Airbnb *account* can hold calendar and prices [API]. All homes of the account move the same day |
| And on Booking.com? | Home by home: each property chooses its own partner [API]. In the Extranet the name to pick is **FantasticStay**, not Repull [S3]: same founder |
| Is there a place to test? | A demo account with 3 made-up homes, **reading only**: every write is refused [API]. There is no Booking.com test property for us either: only partners get those [S4] |
| Past 1,000 calls a month? | $1 per 1,000, with a spending limit we set [API] |
| Can we send the same message twice by accident? | No, if each send carries its own key [API] |
| Can bookings be matched with Smoobu's? | Yes, by the channel's confirmation code: Kozy already keeps it (`booking.reference_id`) |
| What about stays already booked, on moving day? | They come back by themselves once the channel is connected. Creating them again would double them [S5] |
| Is guest data covered (GDPR)? | A data processing agreement exists and leaves us in charge of the data. It lets Repull use anonymised data for its own products, AI included [S6]. Storage place not found |
| Are they approved by the channels? | They say so. Booking.com's or Airbnb's own lists were not found, so **not proven** |
| Can the free plan send prices and free nights? | **Not written anywhere.** Free is described with read-only or messaging access [S1] |
| Are webhooks in the free plan? | **Probably not:** listed under the $99 plan only [S7] |

### Traps found
1. **Making a listing active can open the property for sale on Booking.com by itself** [API]. Kozy must close the nights first.
2. **Nights beyond about 12 months are not stored** by Repull's sync [API]. Unknown must never be read as free.
3. **A direct booking is accepted without checking the dates.** Kozy must check first.
4. **Airbnb removes links, emails and phone numbers from messages.** Repull says when it did [API]: Kozy must show it, since our arrival
   messages contain access details.
5. **Do not connect Smoobu itself to Repull.** That is offered, but writing to Smoobu is on by default [API]. Kozy compares both sides itself.
6. **Do not use their code library.** Its licence asks for a "Powered by Repull" notice and has its own terms, and it changes
   often. Kozy calls the API directly, as it does for Smoobu.
7. **Repull stops calling Kozy after 10 failures in a row** [S8]. The daily full check stays, and the owner is alerted.
8. **Cleaner messages are live to the real numbers** since 2026-12-30. Any step that touches cleanings starts by pausing them.

## Cost

| Way to learn about new bookings | Calls a month | Cost |
|---|---|---|
| Repull tells Kozy (webhooks) + one full check a day | A few hundred | **Free**, but webhooks are probably only in the $99 plan |
| Kozy asks every 10 minutes | About 4,300 | About $3.50 |
| Kozy asks every 5 minutes | About 8,600 | About $8 |

Reading messages adds calls. Kozy is built to work both ways. Limit to set on the account: $10 a month.

## Steps

Each step ends with a check, and the next one waits for it.

### Step 0: account and two questions (owner, no risk)
1. In the Booking.com Extranet, open Account › Connectivity provider and **search for FantasticStay. Do not click Connect.** If it is there, Booking.com
   accepts them: that is the missing proof.
2. Create the free account and connect **nothing**. Send this to hello@repull.dev:

> I run 3 homes, each on Airbnb and Booking.com, with my own open-source app. Can I use the Free plan as my real channel manager?
> 1. Does Free allow full access on both channels: sending prices and availability, every day?
> 2. Are webhooks included in Free? If not, can I stay on Free and buy extra calls at $1 per 1,000?

**Go on if** FantasticStay is in the list and the first answer is yes. If full access needs the $99 plan, stop: Smoobu or Beds24 costs
less. Step 1 is useful in every case.

### Step 1: free Kozy from Smoobu's numbers (code, still on Smoobu)
- One plug for any partner: homes, bookings, free nights, prices, messages. Smoobu is the first one behind it.
- Kozy's own booking number for sent messages, cleanings, and each home's codes and notes.
- Removing a key never switches to iCal by itself. Stays more than 12 months ahead are read too.

**Passed when:** all tests pass, and one week on Smoobu shows the same bookings, cleanings and messages as before.

### Step 2: read from Repull, next to Smoobu (14 days)
- Build the Repull reader against the demo account. The key is stored encrypted, one per owner.
- Connect Airbnb in **read only**.
- Booking.com stays on Smoobu. Optional: Repull can read it too if you invite its user in the Extranet, without giving a password and without
  replacing Smoobu [S9]. It sees guest data, so remove that user after the test.
- A page in Kozy compares both sides: missing booking, other dates, other price, other status, and how late each one arrived.
- Kozy sends nothing through Repull.

**Passed when:** 14 days without an unexplained difference on Airbnb, at least one new booking and one change or cancellation seen, and
Smoobu still connected.

### Step 3: write tests (no real guest)
- Kozy works out the free nights, sends them, then **reads them back**. Failed sends are tried again, and the owner is alerted after 10 minutes.
- Run the test list below against a copy of Repull's answers inside our own tests, since no test property is available.
  This proves Kozy's side only. The first real write is step 4, on one home.
- After each write to Booking.com, read it back: it can say "OK" without having applied the price [S4].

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

1. Step 0: the Extranet check, the account and the two questions.
2. Approval of step 1.
3. Are all Airbnb listings on one account? Which home is the quietest?

## Sources

Checked on 2026-12-30.

- **[S1]** [Repull for operators](https://repull.dev/for/operators), [pricing](https://repull.dev/pricing)
- **[S2]** [Alongside your PMS](https://repull.dev/docs/alongside-your-pms)
- **[S3]** [Connect Booking.com](https://repull.dev/docs/channels/booking/connect)
- **[S4]** [Booking.com API access](https://repull.dev/booking-com-api-access), [Booking.com pricing](https://repull.dev/docs/channels/booking/pricing). The operators page
  mentions a test property without saying how to get one
- **[S5]** [Channel links and cutover](https://repull.dev/docs/migrate/cutover)
- **[S6]** [Privacy policy](https://repull.dev/privacy)
- **[S7]** [Pricing](https://repull.dev/pricing)
- **[S8]** [Troubleshooting](https://repull.dev/docs/troubleshooting)
- **[S9]** [Connect with Extranet login](https://repull.dev/docs/channels/booking/extranet)
