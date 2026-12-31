# Booking sites: one website per home (plan, 2026-12-31)

**Goal (owner):** each home gets its own Kozy website where guests book and pay without Airbnb or Booking.com.
**Status:** deposit, contract and price agreed by the owner; the request step below is proposed. Only the mockup exists; nothing is built, bought or connected.

## How it works

1. A guest opens `<home>.mykozy.online`, picks free dates and sees the full price.
2. They read and sign the contract in two clicks, then enter their card. The amount is blocked, not taken.
3. The owner accepts within 24 hours, as on Airbnb. Kozy then takes the money and creates the booking in Smoobu, which closes the dates on Airbnb and Booking.com.
4. The signed contract and receipt go out by email.
5. The day before arrival, the deposit is blocked on the card. The door code is sent only once it is.
6. After departure, the cleaner's photos show any damage. The owner releases the deposit or keeps a part.

The home page follows Airbnb's order: photos, facts, score, highlights, bedrooms, amenities, map, host, things to know.
One page design serves every home. Only the photos, texts, amenities, rules and prices change.

## Address

- `kozy.online` is on another host and is not known to be ours. **`mykozy.online` is ours** and already leads to Kozy.
- A wildcard record (`*.mykozy.online`) points every home at Vercel; Kozy adds each name through Vercel's API. This should leave the
  domain's email settings alone. Vercel's own wildcard needs its name servers [1], which would mean moving the email records too.
- Kozy finds the home from the address. Sites are off until the owner turns them on.

## Photos and texts

| Source | Photos | Texts and amenities |
|---|---|---|
| Airbnb public listing | Yes: 36 for the villa, 23 for the flat, 1,200 px | Yes |
| Smoobu | None in the details its API returned | Amenities, beds, capacity |
| Booking.com | Not tried: Airbnb was enough | Not tried |

- Import once, then the owner edits in Kozy. No daily copy: Airbnb can change or block its page at any time.
- Import only the owner's own listings. Original photo files are better when available.
- Leave out photos with maps, QR codes, screenshots or people.
- Show the Airbnb score with its source. Do not copy guests' reviews.
- **To correct first:** the villa takes 9 adults and 3 children (owner). Airbnb says 9 guests and Smoobu 13: align both. Smoobu says both homes are
  wheelchair accessible, and Airbnb lists a shared pool and beach access for the villa: check all three.

## Deposit

| Option | For | Against |
|---|---|---|
| **Block the amount on the card (Stripe)** | Money is secured, nothing is debited, built into Kozy | Lasts 5 to 7 days [2] |
| Save the card, charge after damage | Works for any length | The bank can refuse, the guest can dispute |
| Swikly (specialist) | Made for this | One more service and fee; price not confirmed |
| Bank transfer | Simple | Real money to hold and send back |

**Recommended:** block it the day before arrival, and check Stripe's `capture_before` date for each card. A normal 3-night stay fits. For
longer stays, make a new block before the old one ends, or ask Stripe for 30-day holds: they need special pricing [3].

- No block, no door code: Kozy already sends that message, so it can wait for the deposit.
- Amounts (owner): 500 euros villa, 150 euros flat.
- Released automatically 1 day after departure, unless the owner acts. Reminder to the owner before that.
- Keeping a part needs an amount, a reason and photos. The guest receives them.
- Damage above the deposit is claimed with the contract. The contract can also require the guest's own insurance [4].
- Airbnb's host cover does not apply to these bookings.

## Contract

**Signed before payment, not after.** After payment, a guest who refuses to sign is a paid booking without a contract.

- French law wants every holiday let offer and contract in writing, with the price and a description of the home (Code du tourisme, L324-2).
- Content [5]: both parties, address, dates and times, price and payment, deposit (amount, method, return date), tourist tax,
  registration number, maximum guests, pets, cancellation, inventory. We add house rules, parties, noise and pool safety.
- **Two clicks (owner: fewer than three):** "Read and sign" opens one page with every term, "Sign" at the bottom signs it. The name comes
  from the booking form. No account, no download, no outside signing service.
- Kozy fills it in, records the acceptance (name, time, version of the text) and emails the PDF. Have the template checked once by a professional.

## Before the first site goes live

- **Registration number:** compulsory in every offer since 20 May 2026 (L324-2), on Leboncoin as well.
- **Private or professional owner:** the offer must say which, under the tax definition (L324-2). Ask the accountant.
- **Tourist tax:** Kozy must add the town's rate, and the owner pays it to the town.
- **Town and building rules** for the flat: change of use, co-ownership rules.
- **Legal notice, privacy and cancellation pages** on each site.

## Leboncoin

- One ad per home, with its photos, price, registration number and deposit.
- **To check before posting:** its rules page could not be opened. Search results suggest that ads sending people to another site may be
  refused. If so, publish without a link and send the site address in the reply.
- Warn guests that they never pay by transfer or outside the site: fake rental ads are common there.
- Give each ad its own link, so Kozy can count the bookings it brings.

## Costs

- Stripe: 1.5 % + 0.25 euro for a standard European card, 2.5 % + 0.25 euro for a UK card [6]. No monthly fee is planned.
- Hosting: the current Vercel Pro plan. Domain: already owned.
- Direct price: about 10 % under the Smoobu price is proposed (used in the mockup).

## Build order

Each step is its own pull request. Steps 3 and 4 touch payments: independent review first.

1. **Site content.** Tables for the site, photos and rules; Airbnb import; "Website" page in Kozy to edit, preview and turn on.
2. **Public site.** Address to home, listing page, live prices and free dates. Read only: guests can look, not book.
3. **Booking and payment (Stripe test mode).** Block the card, check the dates again, create the Smoobu booking, then take the
   money. If the dates are gone, the card is released: nobody pays for a taken home. Contract PDF and emails.
4. **Deposit.** Block, renew, release, keep a part; door code waits for it; screen for the owner.
5. **Go live.** Real Stripe account, one real booking by the owner, then refund it. Then Leboncoin, the flat first.
6. **Later, other Kozy owners.** Stripe Connect, so each owner is paid directly. Kozy then has the legal duties of a platform (L324-2-1).

### Technical notes

- New code in `backend/src/sites/` and `backend/src/routes/sites.ts`; `/api/site/*` is public, limited in rate, and never returns the exact
  address, the door code or another guest's data.
- Reuse the checks in `create()` of `routes/calendar.ts` (live dates, then Smoobu). Move them to a shared function.
- The server calculates the price; the browser's amount is never trusted. Stripe events are verified and safe to receive twice.
- If the payment fails after Smoobu accepted, cancel that booking and alert the owner.
- Photos: file storage, not the database (cleaning photos are in it today and are much smaller in number).
- Refuse a second booking of the same nights in Kozy itself, for two guests paying at the same moment.

## Owner decisions

| Question | Proposed |
|---|---|
| Address | `villa-miami` and `t2-balcon` on `mykozy.online` |
| Deposit | Agreed: 500 euros villa, 150 euros flat, from the day before arrival to the day after departure |
| Direct price | Agreed: 10 % under Smoobu |
| Contract | Agreed: signed on the page before the card, in two clicks |
| Accepting guests | Proposed: the owner accepts each request within 24 hours |
| Payment | In full when the owner accepts |
| Cancellation | Full refund until 30 days before, then none |
| Stripe | The owner opens the account: identity and bank details needed |

## Sources

Read on 2026-12-31. 1 and the Leboncoin and Swikly points come from search summaries; the others were opened.

1. [Vercel: domains for many sites](https://vercel.com/docs/platforms/multi-tenant-platforms/configuring-domains)
2. [Stripe: place a hold](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method.md)
3. [Stripe: extended authorization](https://docs.stripe.com/payments/extended-authorization.md)
4. [Service-public: insurance](https://www.service-public.gouv.fr/particuliers/vosdroits/F2721)
5. [Service-public: holiday let contract](https://www.service-public.gouv.fr/particuliers/vosdroits/F2045)
6. [Stripe prices, France](https://stripe.com/fr/pricing)

Law: Code du tourisme, L324-1-1, L324-2 and L324-2-1, versions in force since 2026-05-20.
