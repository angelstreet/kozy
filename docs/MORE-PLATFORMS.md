# More booking platforms: Abritel, Expedia, Leboncoin, SeLoger (plan, 2026-12-31)

**Goal (owner):** every night sold.
**Status:** proposed. No listing created, nothing connected, no code written.

## Can we add them?

| Platform | Possible? | How | Prices | Guest messages |
|---|---|---|---|---|
| **Abritel / Vrbo** (one company) | **Yes, first** | Calendar link with Smoobu, both ways [1] | By hand on Abritel | On Abritel |
| **Expedia** | **Through Abritel** | Expedia's site sends holiday homes to Vrbo, and says a Vrbo listing can be shown on Expedia [2] | Same as Abritel | Same as Abritel |
| **Leboncoin** | **Yes, second** | An ad. It reads one calendar, from Airbnb or Abritel [3] | By hand | On Leboncoin |
| **SeLoger** | **No, not for short stays** | It sold its holiday sites to HomeToGo in 2022 [4] | - | - |

- Smoobu does have a direct Expedia link, but it needs an Expedia Property ID, one per home [1]. Try it only if Abritel does not show the
  home on Expedia.
- HomeToGo is not a way round for SeLoger: a Smoobu article says owners in France cannot be listed there [5].
- Kozy cannot connect to any of them by itself. Smoobu stays in the middle.

## The risk: two guests for the same night

Airbnb and Booking.com are closed by Smoobu at once. **A calendar link is slow:** a few hours, up to 12 according to one seller [6].

1. **Abritel on "request to book", not instant.** The owner accepts only after Kozy shows the nights free.
2. **At least 2 days' notice** on Abritel and Leboncoin, so last-minute nights stay on the fast channels.
3. **Leboncoin: enter the booking in Kozy first, then accept.** That closes the nights everywhere. Leboncoin gives 72 hours to answer [7].
4. Leboncoin reads the **Airbnb** calendar link: Smoobu already closes Airbnb for every booking. To confirm in step 2.

**The full connection** (prices, bookings and confirmed guests' messages, no delay) exists for Abritel through Beds24 [8], not through Smoobu. It means leaving
Smoobu: see [SMOOBU-MIGRATION.md](SMOOBU-MIGRATION.md). Do it only if Abritel brings enough bookings.

## Costs

| | Owner pays |
|---|---|
| Abritel | 8 % before VAT per booking (5 % commission + 3 % payment) [2][9]. A yearly plan is reported at 349 euros [9]: not at first |
| Leboncoin | Basic ad free, no commission; paid options to move the ad up [7] |
| Smoobu | No extra cost found for calendar links: check the plan |

## Steps

Each step waits for the check of the one before.

### Step 1: sell the short gaps (no new platform)
Kozy can already sell a gap shorter than the minimum stay (`gaps` in the price settings), but it is off by default. Choose the shortest stay
worth a cleaning, home by home, and approve the list before it is sent.
**Passed when:** the gaps show as bookable on Airbnb and Booking.com.

### Step 2: Abritel, one home
1. Owner: create the account (identity, bank, tax number) and the listing. Kozy prepares the texts; photos come from the originals.
2. Request to book, 2 days' notice, registration number shown, price raised to cover the commission.
3. Exchange the two calendar links. On Abritel, turn off "Export tentative bookings" [1].
4. Test: block two far-off nights in Kozy and time how long Abritel takes to close them; then the reverse. Check that a block does not come
   back from Abritel as a false booking.
**Passed when:** both directions work, the delay is known, and 14 days pass without a mistake. Then look for the home on Expedia.

### Step 3: Kozy ready for these bookings (code, one pull request)
- Name and colour for Abritel and Leboncoin in the calendar and the figures. Today they would show under Smoobu's raw name.
- "Where from" when adding a booking by hand, so Leboncoin is not counted as Direct.
- A calendar link brings no price: ask the owner for it, otherwise the stay counts as zero in the figures.
- Automatic messages cannot be assumed to reach these guests: remind the owner to send the arrival message on the platform.
- Tests: an Abritel stay without a price creates its cleaning, and is not taken for an owner block.
- Alert when a new booking overlaps another one.

Can be built while step 2 is waiting.

### Step 4: Leboncoin
One ad per home, with the calendar link from Airbnb. The first booking is entered in Kozy before it is accepted. The link to our own
[booking site](DIRECT-BOOKING-SITES.md) comes later, if Leboncoin allows it.

### Step 5: decide after 90 days
| Result | Then |
|---|---|
| Bookings on nights that were empty | Add the second home |
| Bookings, but prices by hand take too long or a near double booking | Beds24 for the full connection |
| Nothing | Stop the listing: it costs nothing without a booking |

## What 100 % really means

- Count nights sold out of nights **open to guests**. Nights kept by the owner do not count.
- One- and two-night holes between stays always appear. **95 % is an excellent result**; the last 5 % usually costs more in discounts and
  cleanings than it brings.
- A new platform helps most in low season and in homes with empty weeks. It does little for a home that is nearly full.

## To confirm

- Abritel's fees and conditions for France: its help pages could not be opened. The 8 % comes from Vrbo's general page and a French article.
- Whether "request to book" listings are also shown on Expedia.
- Who collects the tourist tax on Abritel and on Leboncoin.
- Leboncoin: current fees, how often it reads the calendar, and whether links are allowed in an ad.

## Sources

Read on 2026-12-31. Pages 2, 3, 7, 8 and 9 were opened; 1, 4, 5 and 6 were read through search summaries only.

1. [Smoobu help: channels](https://support.smoobu.com/hc/en-us/articles/38213700242066), [Vrbo](https://support.smoobu.com/hc/en-us/articles/360018462060)
2. [Expedia Group: vacation rentals](https://partner.expediagroup.com/en-us/industries/vacation-rentals)
3. [Leboncoin help: calendar](https://assistance.leboncoin.info/hc/fr/articles/360021741239-Tourisme-H%C3%B4te-Comment-synchroniser-mon-calendrier-de-r%C3%A9servation)
4. [HomeToGo buys Amivac from SeLoger](https://www.mysweetimmo.com/2022/01/05/location-saisonniere-hometogo-rachete-amivac-au-groupe-seloger/)
5. [Smoobu: HomeToGo](https://www.smoobu.com/en/blog/list-your-property-directly-on-hometogo-and-connect-smoobu/)
6. [Rentals United on calendar links](https://www.rentalsunited.com/?p=11094)
7. [Holidu: Leboncoin guide, June 2026](https://www.holidu.fr/magazine/leboncoin-guide-location-saisonniere)
8. [Beds24: Vrbo setup](https://wiki.beds24.com/index.php/VRBO_Setup)
9. [PriceLabs: Abritel fees, April 2026](https://hello.pricelabs.co/fr/blog/frais-de-service-abritel/)
