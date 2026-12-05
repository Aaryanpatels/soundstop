# SoundStop

A marketplace for buying and selling physical music: vinyl, CDs and cassettes.
Software Engineering, Fall 2026, Group 3.

Buyers search by artist, title, format, genre and condition grade, compare copies of the same
release, check out with a simulated card payment (or Stripe test mode), track shipments and review
sellers. Sellers list records (with MusicBrainz autofill), ship orders with validated tracking
numbers and see their sales. Admins moderate listings and users, edit marketplace policies and
read the audit log.

## Run it

You need Node.js 20 or newer (the team standard is Node 22).

```bash
npm install
npm start
```

Open http://localhost:5000. That's all: with no `DATABASE_URL`, the app runs an embedded
PostgreSQL (PGlite) stored in `./data/pglite`, creates the schema and seeds demo data on first
start.

### With Docker Compose and PostgreSQL 17 (the team setup)

```bash
docker compose up --build
```

This starts PostgreSQL 17 and the Express app on port 5000, runs migrations and seeds the
database once.

To use your own PostgreSQL without Docker, set `DATABASE_URL` in `.env` (see `.env.example`).

### Other commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start with auto-restart on file changes |
| `npm test` | Run the 36 API tests (Vitest + Supertest, in-memory database) |
| `npm run seed` | Seed an empty database |
| `npm run reset` | Drop everything and re-seed |

## Demo accounts

| Role | Email | Password |
| --- | --- | --- |
| Admin | admin@soundstop.test | Admin1234 |
| Buyer (has a want list and orders) | maya@soundstop.test | Demo1234 |
| Seller, established (Needle Drop Records) | groove@soundstop.test | Demo1234 |
| Seller, new and unverified (Fresh Pressings) | fresh@soundstop.test | Demo1234 |

Other sellers: bluenote@, tapes@, crates@, secondspin@, waxmuseum@, lowend@.
Other buyers: theo@, ana@, kwame@, lucy@, omar@, grace@, diego@, hannah@, ravi@, nora@, ben@.
All use `@soundstop.test` and `Demo1234`. The sign-in page has one-click buttons for the main ones.

## Test cards (simulated processor)

Use any future expiry date and any 3-digit CVC.

| Card number | Result |
| --- | --- |
| 4242 4242 4242 4242 | Approved (Visa) |
| 5555 5555 5555 4444 | Approved (Mastercard) |
| 4000 0000 0000 0002 | Declined |
| 4000 0000 0000 9995 | Insufficient funds |
| 4000 0000 0000 0069 | Expired card |
| 4000 0000 0000 0119 | Processor unavailable (503, try again) |

Numbers that fail the Luhn check are rejected before any payment attempt is recorded. Only the
brand and last 4 digits are ever stored.

## Optional integrations

All three are off by default and the app works fully without them.

- **Stripe Checkout (test mode).** Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. The order
  page then offers "Pay with Stripe", and `POST /api/webhooks/stripe` verifies signatures and
  records each event once in `stripe_webhook_events`. Run
  `stripe listen --forward-to localhost:5000/api/webhooks/stripe` to get a webhook secret locally.
- **Firebase Authentication.** Set `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` and
  `FIREBASE_AUTH_DOMAIN`, and enable Google sign-in in the Firebase console. The server verifies
  Firebase ID tokens against Google's public keys and links them to a SoundStop account.
- **MusicBrainz.** On by default. In the listing editor, sellers enter a barcode or artist and
  title and the form fills in year, label, catalog number and cover art from the Cover Art Archive.
  Requests are throttled to one per second as MusicBrainz asks. Set `MUSICBRAINZ_LOOKUP=off` to
  disable.

## How it's built

```
public/            Vanilla HTML/CSS/JS front end (ES modules, no build step)
  js/pages/        One module per screen: browse, record, cart, checkout, orders, sell, admin...
  js/ui/           Escaping template helper, dialogs, charts, SVG record sleeves
server/
  index.js         Starts the server, runs migrations, seeds, schedules jobs
  app.js           Express: security headers, CORS, JSON errors, static files
  core/api.js      Every /api route with its zod schema and role check
  core/services/   Business logic: accounts, catalog, commerce, payments, community, admin
  core/policies.js Configurable business policies (stored in the database)
  core/pricing.js  Shipping, tax, commission and tracking-number rules
  core/jobs.js     Expire unpaid orders, auto-deliver, prune old cart items
  db/              Migrations, PGlite and node-postgres adapters
  seed/            Deterministic demo data (68 real albums, 8 shops, 12 buyers)
tests/             API tests grouped by requirement
docs/              Requirements map and API reference
```

Key decisions:

- **Prices are integer cents** everywhere, as in the midterm schema.
- **Every response is JSON with a `success` flag.** Errors look like
  `{ "success": false, "error": { "code", "message", "details" } }` with 400 for bad input,
  401/403 for auth, 404, 409 for conflicts, 422 for policy violations and 402 for declined cards.
- **Business rules are data, not code.** Commission, payment window, quantity limits, shipping
  rates, tax rates, price limits and review rules live in the `business_policies` table. Admins edit
  them in the app with validation, every change is audited, and policy text is full-text searchable
  with highlighted matches.
- **No overselling.** Checkout decrements stock with a conditional update inside a transaction, so
  two buyers racing for the last copy get one success and one clear "sold out" message. Stock is
  held for the payment window (15 minutes by default) and released if the order isn't paid.
- **Order items keep snapshots** of title, artist, grade, seller and price, so history survives
  listing edits and removals.
- **Role checks happen on the server** for every route. The front end hides what you can't use,
  but the API is the gatekeeper.

## Demo data

The seed script is deterministic (fixed random seed), so every teammate gets the same data on a
fresh install. It creates 68 real releases across 11 genres, about 155 listings with realistic
grade and price spreads, about 90 orders (paid, shipping and completed), 50 reviews, a want list, one listing held for review
and one removed counterfeit, so every screen has something to show.

## UI references from 21st.dev

The UI is vanilla JS, so these React components were used as structure references and rebuilt
with SoundStop's own tokens rather than installed:

- Order timeline on the order page: [Delivery progress by ibrandify](https://21st.dev/@ibrandify/components/delivery-progress)
- Cart drawer: [Drawer (shopping cart) by Efferd / shaban](https://21st.dev/@shaban/components/drawer)

The visual system (label red, ink, sticker yellow, Archivo in expanded widths, procedural record
sleeves, Goldmine grade stickers) was built from the team's "Side A / Side B" slide style.
