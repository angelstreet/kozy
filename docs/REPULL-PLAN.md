# Moving from Smoobu to Repull: plan (2026-12-30)

**Status: on hold, not started.** Smoobu stays until we find a really free solution (owner, 2026-12-31): see
[the decision](SMOOBU-MIGRATION.md#decision-smoobu-stays-until-something-is-really-free).
**Goal:** Kozy holds the calendar, prices, messages and history. Repull only carries them to Airbnb and Booking.com, and can be
replaced. Why Repull, and the other choices: [SMOOBU-MIGRATION.md](SMOOBU-MIGRATION.md).

Facts marked **[API]** were read in Repull's published API definition (`@repull/types` 0.2.120, on npm). They describe what it says it does:
nothing has been tried with a real account. Facts marked **[S]** come from search summaries of Repull's own pages (sources at the end), as the site
could not be opened from the work environment.

## Verdict of the review

**No free service was found that does Smoobu's job and lets Kozy connect to it.**

- **Repull's free plan is for building and testing.** Its own documentation says an account can be marked as needing a paid plan, "for example,
  running production listings on Free". Kozy is then refused until the plan is paid [R1]. The paid plan is $99 a month [S7]: more than Smoobu.
- **The other free ones** (Hospitable Essentials, Nobeds, Zugrow) keep their API for a paid plan or do not mention one: see
  [SMOOBU-MIGRATION.md](SMOOBU-MIGRATION.md).
- **The cheapest real replacement found is Beds24**, about 23.50 euros a month for 2 homes on 2 channels (our sum from its price list). It has
  what Kozy needs: bookings, calendar, prices, messages, and it closes the nights on the other channels itself. Smoobu's list price for 2 homes is
  about 44 to 47 euros according to reviews: compare with the real invoice.

| Choice for 2 homes | A month | Advice |
|---|---|---|
| Stay on Smoobu | Current invoice | **For now.** Kozy already works with it |
| Beds24 | About 23.50 euros | **The one to move to**, if about 20 euros a month is worth a moving day |
| Repull Free | 0 | Only if Repull agrees **in writing** to real daily use by 2 homes |
| Repull Starter | $99 | No |

**What happens next:** step 0, then step 1, which is useful whichever partner is chosen. Steps 2 to 5 below are written for Repull. For Beds24 the order,
the moving day and the test list stay the same, but its connection details must be checked first.

## What we know now

| Question | Answer |
|---|---|
| Is a home on both channels one listing or two? | **One.** "A listing counts once, whatever channels it is on" [S1]. So our 2 homes fit the limit of 3 |
| Can it run next to Smoobu on Airbnb? | **Yes, reading only.** Repull has "read only" and "messaging" access, made to work beside another tool [API]. Their guide says nothing is disconnected or replaced [S2] |
| Can one Airbnb home move before the others? | **No.** Only one tool per Airbnb *account* can hold calendar and prices [API]. All homes of the account move the same day |
| And on Booking.com? | Home by home: each property chooses its own partner [API]. In the Extranet the name to pick is **FantasticStay**, not Repull [S3]: same founder |
| Is there a place to test? | A demo account with 3 made-up homes, **reading only**: every write is refused [API]. There is no Booking.com test property for us either: only partners get those [S4] |
| Past 1,000 calls a month? | $1 per 1,000, with a spending limit we set [API] |
| Can we send the same message twice by accident? | No, if each send carries its own key [API] |
| Can bookings be matched with Smoobu's? | Yes, by the channel's confirmation code: Kozy already keeps it (`booking.reference_id`) |
| What about stays already booked, on moving day? | They come back by themselves once the channel is connected. Creating them again would double them [S5] |
| Is guest data covered (GDPR)? | A data processing agreement exists and leaves us in charge of the data. It lets Repull use anonymised data for its own products, AI included [S6]. Stored in the United States [R2] |
| Are they approved by the channels? | They say so ("certified software partner" for Airbnb). Booking.com's or Airbnb's own lists were not found, so **not proven** |
| Can the free plan send prices and free nights? | **Not written anywhere**, and running real homes on it can get the account blocked until it pays [R1] |
| Are webhooks in the free plan? | **Yes**, the pricing page now lists them under Free [S7] |
| Does Repull close Booking.com by itself after an Airbnb booking? | **Not written clearly.** It never reopens a booked night [API], but no page promises the closing or its delay. Kozy would have to send it too |

### Traps found
1. **Making a listing active can open the property on Booking.com**, if Booking.com still has it as "being built" [API]. Ours are already live, so
   this is unlikely, but Kozy closes the nights first anyway.
2. **Nights beyond about 12 months are not stored** by Repull's sync [API]. Unknown must never be read as free.
3. **A direct booking is accepted without checking the dates.** Kozy must check first.
4. **Airbnb removes links, emails and phone numbers from messages.** Repull says when it did [API]: Kozy must show it, since our arrival
   messages contain access details.
5. **Do not connect Smoobu itself to Repull.** That is offered, but writing to Smoobu is on by default [API]. Kozy compares both sides itself.
6. **Do not use their code library.** Its licence asks for a "Powered by Repull" notice and has its own terms, and it changes
   often. Kozy calls the API directly, as it does for Smoobu.
7. **Repull stops calling Kozy after 10 failures in a row** [S8]. The daily full check stays, and the owner is alerted.
8. **Full access on Airbnb turns "request to book" into "instant book"** on every listing of the account [S2]. Note the setting before, put it back after.
9. **Full access is refused while Smoobu still holds the Airbnb account** [R3]. Smoobu must be disconnected first, so for a while nobody closes nights.
10. **Cleaner messages are live to the real numbers** since 2026-12-30. Any step that touches cleanings starts by pausing them.

## Cost

| Way to learn about new bookings | Calls a month | Cost |
|---|---|---|
| Repull tells Kozy (webhooks) + one full check a day | A few hundred | Free, within the limits of the verdict |
| Kozy asks every 10 minutes | About 4,300 | About $3.50 |
| Kozy asks every 5 minutes | About 8,600 | About $8 |

Extra calls are paid in advance (at least $5). With no credit left, Repull refuses every call until the next month [R4]. Reading messages adds calls. Kozy is built to work both ways. Limit to set on the account: $10 a month.

## Steps

Each step ends with a check, and the next one waits for it.

### Step 0: decide (owner, no risk)
1. Look at the Smoobu invoice: price a month and end date. If moving to Beds24 saves too little, stop here and keep Smoobu.
2. If free matters most, send this to hello@repull.dev. Connect **nothing** before the answer:

> I own 2 homes, each on Airbnb and Booking.com, and I run them with my own open-source app. Your billing_required page gives "running production
> listings on Free" as a reason to require a paid plan.
> 1. May I use Free as the real, daily channel manager for these 2 homes, with full access, prices and availability on both channels?
> 2. When a booking arrives on Airbnb, do you close the nights on Booking.com yourselves, and how fast?

3. If the answer is yes, open Account › Connectivity provider in the Booking.com Extranet and **search for FantasticStay. Do not click Connect.** If it is
   there, Booking.com accepts them.

**Go on with Repull if** both answers are yes, in writing, and FantasticStay is in the list. **Otherwise** choose between Smoobu and Beds24.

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

- Move Booking.com for this home with the moving-day list. The other home does not change.
- Try the way back to Smoobu once, on purpose, then return to Repull.

**Passed when:** 14 days without a difference, at least one ordinary booking received, prices and minimum stays right on Booking.com's own
page, and the way back worked. **Cost:** the Airbnb bookings this home may miss.

### Step 5: everything else, the same day
Both homes on Airbnb, and the second one on Booking.com, on a quiet weekday morning with both screens open.

**Passed when:** 30 days without a difference. Only then cancel Smoobu.

**Shortest time:** 5 weeks of waiting in steps 1, 2 and 4, plus the 30 days at the end. Best done before spring: not in July or August,
when Gignac is full.

## Moving day

1. Pause guest messages, cleaner messages and price sending for the homes concerned.
2. Save the database, and every future Smoobu booking with its confirmation code.
3. Close all free nights on the channels concerned. From here nothing new can be booked.
4. **Booking.com:** choose Repull (FantasticStay) as connectivity provider in the Extranet. **Airbnb:** note each home's booking settings,
   disconnect Smoobu, then connect Repull again with full access and put the settings back.
5. Tie each Airbnb listing and Booking.com room to the same Repull listing. Check that the count is 2.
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

1. The Smoobu invoice: what is paid a month, and until when.
2. The choice in step 0: stay, Beds24, or ask Repull.
3. Are all Airbnb listings on one account? Which home is the quietest?

## Sources

Checked on 2026-12-30. The R pages were opened during the review.

- **[R1]** [Repull: billing_required](https://repull.dev/docs/errors/billing_required)
- **[R2]** [Repull: data processing agreement](https://repull.dev/dpa)
- **[R3]** [Repull: connecting accounts](https://repull.dev/docs/oauth-connect)
- **[R4]** [Repull: credits and usage](https://repull.dev/docs/credits-and-usage)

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
