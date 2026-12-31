# Booking sites: one website per home (plan, 2026-12-31)

**Goal (owner):** each home gets its own Kozy website where guests book and pay without Airbnb or Booking.com.
**Status:** deposit, contract, price, approval step and refund rule agreed by the owner. Steps 1 to 5 are built, with Stripe test payments. Both sites are still off.

## How it works

1. A guest opens `<home>.mykozy.online`, picks free dates and sees the full price.
2. They send a request with their details. **Nothing is paid and no card is asked.** The page says the owner answers within 24 hours.
3. The owner gets an email with the guest, dates and total, and two buttons: approve or decline.
4. The guest gets the answer by email. Declined: nothing was charged. Approved: a link to sign the contract (two clicks) and pay.
5. Once paid, Kozy creates the booking in Smoobu, which closes the dates on Airbnb and Booking.com, and emails the contract and receipt.
6. The day before arrival, the deposit is blocked on the card. The door code is sent only once it is.
7. After departure, the cleaner's photos show any damage. The owner releases the deposit or keeps a part.

No answer after 24 hours: the request ends and the guest is told by email (proposed). After approval the guest has 24 hours to pay, then the
link ends (proposed). Until payment, Airbnb or Booking.com can still sell the dates, so Kozy checks them again before taking the money.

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
- **Legal notice, privacy and cancellation:** built, one window at the bottom of each site. A professional host must add more (company, address).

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

Each step is its own pull request. Steps 4 and 5 touch payments: independent review first.

1. **Site content.** Tables for the site, photos and rules; "Booking websites" page in Kozy to edit, preview and turn on. **Built.** Not built: the Airbnb import (the first two
   homes are filled in by hand).
2. **Public site.** Address to home, listing page, live prices and free dates. Read only: guests can look, not book. Light by default; the guest can switch to dark and the choice is kept. **Built**,
   at `/site/<name>`; the names on `mykozy.online` come with step 6.
3. **Requests.** Request form, email to the owner, approve or decline page, answer to the guest, 24-hour limit. No payment yet. **Built.** The email buttons open a page that asks
   to confirm, so a mail program that opens links answers nothing. Approved nights are held in Kozy for 24 hours (less when arrival is near). The ten-minute
   messaging run closes late requests and sends again an email that failed. Requests that led to nothing are deleted after 30 days.
4. **Contract and payment (Stripe test mode).** Sign, block the card, check the dates again, create the Smoobu booking, then take
   the money. **Built** (`backend/src/sites/pay.ts`). If the dates are gone or Smoobu refuses, the card is released and nothing is charged.
   A request made from the preview of a site that is off uses Stripe's test key and books nothing in Smoobu.
   Kozy asks Stripe for the result when the guest comes back and every ten minutes, so there is no webhook to set up.
   Real payments need the owner's user id in `STRIPE_OWNERS`: all the money goes to one Stripe account until step 7.
   A booking that stays stuck can be stopped by cancelling it in Smoobu: the card is released, or the money paid back.
   Not built: refunds and cancellations of a confirmed booking. For now the owner does them in Stripe and in Smoobu.
5. **Deposit.** Block, renew, release, keep a part; door code waits for it; screen for the owner. **Built** (`backend/src/sites/deposit.ts`), in the
   ten-minute run. Paris time: blocked the day before arrival at 08:00, owner reminded on departure day at 18:00, released the day after at 18:00. A block is
   made again in its last 24 hours; for a short time both blocks are on the card. If the card refuses, the guest can use another card, and the
   owner can send the door code without a deposit. A message with the door code waits, then goes out late. A kept part is taken once; Stripe frees the rest.
   Not built: a booking cancelled or moved in Smoobu after the block is only seen when the block is renewed (release it by hand), and paying back a kept part (by hand in Stripe).
6. **Go live.** Built: the home's address and the pool's safety device in the contract, a contact email, the legal notice, and a home's own web
   address (`KOZY_SITE_HOSTS`, `middleware.ts`; each name also needs a domain in Vercel and a CNAME at the registrar). A site stays off until the
   address, pool answer, contact and registration number are filled in. To do: real Stripe account and `STRIPE_OWNERS`, guest messages
   for Smoobu's "Direct booking" channel (the door code now waits for the deposit), one real booking by the owner, then refund it. Then Leboncoin, the flat first.
7. **Later, other Kozy owners.** Stripe Connect, so each owner is paid directly. Kozy then has the legal duties of a platform (L324-2-1).

### Technical notes

- New code in `backend/src/sites/` and `backend/src/routes/sites.ts`; `/api/site/*` is public, limited in rate, and never returns the exact
  address, the door code or another guest's data.
- Reuse the checks in `create()` of `routes/calendar.ts` (live dates, then Smoobu). Move them to a shared function.
- The buttons in the owner's email open a Kozy page that asks to confirm: mail programs open links by themselves, so a link alone must
  never approve or decline. Links are single use, tied to one request and expire.
- The server calculates the price; the browser's amount is never trusted. The result of a payment is read from Stripe, never from the browser, and handling it twice books once.
- If the payment fails after Smoobu accepted, cancel that booking and alert the owner.
- Photos are in the database, at most 80 per home and 1.5 MB each, like the cleaning photos. Move them to file storage if many owners join.
- Refuse a second booking of the same nights in Kozy itself, for two guests paying at the same moment.

## Owner decisions

| Question | Proposed |
|---|---|
| Websites | Agreed: one separate website per home |
| Address | `villa-miami` and `t2-balcon` on `mykozy.online` |
| Deposit | Agreed: 500 euros villa, 150 euros flat, from the day before arrival to the day after departure |
| Direct price | Agreed: 10 % under Smoobu |
| Contract | Agreed: signed on the page before the card, in two clicks |
| Accepting guests | Agreed: the owner approves or declines by email within 24 hours |
| Payment | Agreed: only after approval. Proposed: in full, within 24 hours |
| Cancellation | Agreed: full refund only until 1 month before arrival |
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
