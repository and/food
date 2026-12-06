# Food of the subcontinent

A comprehensive, attributed list of food from the Indian subcontinent (mains, sides, snacks, breads, sweets, beverages), seeded from Wikipedia, where people register with **where they are from, where they have lived, their spice tolerance and food preferences**, and **vote for the foods they love**.

That profile data is what answers questions like:

| Question | How to ask it |
|---|---|
| Most voted food in India | `/api/insights/top?scope=India` |
| Most voted food in Bangalore | `/api/insights/top?scope=Bangalore` |
| Food in Bangalore most loved by people from Kerala | `/api/insights/top?scope=Bangalore&origin=Kerala` |
| Food in Bangalore preferred by people with a sweet tooth | `/api/insights/top?scope=Bangalore&taste=sweet` |
| Food in Bangalore *you* (from X) should try, because others from X voted for it | `/api/insights/recommend?scope=Bangalore` (logged in), or `&from=Kerala` |

`scope` and `origin` match at any level, so `Bangalore`, `Karnataka` and `India` all work, and `Hyderabad, India` disambiguates. Spelling variants are merged (Bengaluru = Bangalore, Bombay = Mumbai, …). Other filters: `taste`, `diet`, `spiceMin`, `spiceMax`, `category`, `country` (dish origin), `noAlcohol=1`, `limit`.

"Should try" starts with people from your home town, widens to your state and then your country until there is something to show, and never suggests a dish you have already voted for.

## Run it

Needs Node 22.13+ (uses the built-in `node:sqlite`; **no npm install**).

```
npm start            # http://localhost:3000, database in data/food.db
npm test             # end-to-end tests of the five questions above
npm run demo         # loads ~70 SIMULATED users into data/demo.db and serves it, so the charts are not empty
```

Environment: `PORT`, `FOOD_DB` (database path), `COOKIE_SECURE=1` (set behind HTTPS).

## How voting works

A vote is *(user, dish, place)*: "I love Dosa **in Bangalore**". You can only vote for a place you listed as somewhere you have lived (your home town counts), which is what makes "best in Bangalore" mean something. Rankings count **distinct people**, not votes, so one person cannot stack a dish by voting in several places.

## Data and attribution

All 937 dishes were read from these Wikipedia pages (`data/raw/` holds the extracts, `data/sources.json` the page list):

List of Indian dishes · List of Pakistani dishes · List of Bangladeshi dishes · Sri Lankan cuisine · Nepalese cuisine · Bhutanese cuisine · Maldivian cuisine · List of Indian sweets and desserts · List of Indian breads · List of Indian beverages · List of snack foods from the Indian subcontinent.

- Every dish stores the pages it appears on, the name it has on each, and links to each page's edit history (its authors) and licence. The dish screen and the **Sources** page show them.
- Wikipedia text is **CC BY-SA 4.0**. `data/` is derived from it and carries the same licence (share-alike); keep the attribution if you reuse it.
- `npm run seed` rebuilds `data/dishes.seed.json` from `data/raw/`. Re-seeding keeps dish ids (keyed by slug), so votes survive.

### Known limits of the seed data

- **Read through a text extractor, not the live API** (the build sandbox could not reach Wikipedia directly). Each page's copy date is recorded in `sources.json`; a few entries may differ from today's page. Re-extract from the live pages when you can.
- **Merging and clean-up are mine**: spelling variants are merged (e.g. Rasgulla/Rasagola/Roshogolla, Obbattu/Puran poli), and brands, generic spirits and bare ingredients (Old Monk, Indian whisky, Rice, Ghee…) were dropped. The rules are in `scripts/build-seed.js`.
- **Regions** are only what the list stated; empty means the list gave none. For Nepal they are often ethnic groups, not places.
- **Vegetarian / non-vegetarian** is shown only where the source stated it (`unknown` otherwise). The Pakistan and Bangladesh lists' flags were unreliable, so all of those are `unknown`.
- **Coverage is uneven** because Wikipedia's is: India is far larger than the other six countries, and the Wikipedia lists omit many well-known regional dishes. Adding a page is one new file in `data/raw/` and one line in `build-seed.js`.

## Privacy

Votes are stored with the voter's profile, but the app only shows **aggregated counts**, never who voted. With a narrow filter (e.g. one person from a small town) a count of 1 can still point at an individual; consider a minimum group size before going public. Passwords are hashed with scrypt; sessions are random tokens (stored hashed) in an HttpOnly cookie; users can delete their account and all their votes from the profile page.

## Not done yet

Email verification and password reset, a minimum-group-size rule, moderation of free-text places (new places are accepted as typed), and a licence for the code (none chosen yet).
