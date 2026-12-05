# SoundStop requirements map

The team's Report 1 file is the course template and doesn't number requirements, so this list
numbers them (REQ-1 to REQ-19) from the midterm report, the midterm slides and the proposal
slides. Each row says where the requirement lives in the code and which test checks it.
Tests are in `tests/api.test.js`, grouped under the same REQ numbers.

## Requirements

| ID | Requirement | API | Screen | Tests |
| --- | --- | --- | --- | --- |
| REQ-1 | Health check that reports API and database status (503 when the database is down) | `GET /api/health` | Error screen with retry when the API is unreachable | reports health with the database type |
| REQ-2 | Browse active, in-stock listings 20 per page with "Load more", music-specific search (artist, title, barcode) and filters for format, genre, condition grade, price and year; clear empty, no-match and API-down messages | `GET /api/products`, `/api/products/facets`, `/api/products/:id`, `GET /api/categories` | Home, Browse, Record page | lists 20 per page; prefix text search; filters by format, grade and price; rejects invalid filters; shows other copies; hides pending and removed listings |
| REQ-3 | Accounts: register and sign in with validated input; Firebase sign-in when configured; lockout after repeated failures | `POST /api/auth/register`, `/login`, `/firebase`, `GET/PATCH /api/me` | Sign in, Create account | validates registration input; registers, rejects duplicates, signs in |
| REQ-4 | Roles (visitor, buyer, seller, admin) enforced on the server for every route | Middleware in `server/core/api.js` | Header shows only what your role can use | requires sign-in for the cart and blocks buyers from seller and admin routes |
| REQ-5 | A user can open one seller profile with a unique shop name | `POST /api/sellers`, `GET /api/sellers/:id`, `PATCH /api/sellers/me` | Sell > Open your shop, Shop page | lets a buyer open a seller profile with a unique shop name |
| REQ-6 | Sellers create, edit and remove their own listings with price, Goldmine grade, stock and genres; duplicates are pointed to the existing listing; listings with order history are deactivated, not deleted | `POST/PUT/DELETE /api/products/:id`, `GET /api/seller/listings` | Sell > Listings, listing editor | creates a listing that appears in search; rejects a duplicate; only lets sellers edit their own; deactivates instead of deleting |
| REQ-7 | Cart with one active cart per user, per-listing quantity limit, no buying your own listing, warnings when stock or price changes | `GET /api/cart`, `POST/PATCH/DELETE /api/cart/items` | Cart drawer | enforces the per-listing quantity limit; prevents buying your own listing |
| REQ-8 | Checkout quotes shipping per seller (by format, free over a threshold) and state sales tax, places the order without overselling, and holds stock for the payment window | `POST /api/checkout/quote`, `POST /api/orders` | Checkout | quotes shipping per seller and state sales tax; never oversells the last copy; expires unpaid orders and releases stock |
| REQ-9 | Simulated card payment (Luhn, expiry, CVC, test cards for declines and outages) with Stripe Checkout in test mode as an option; only brand and last 4 stored; webhook events processed once | `POST /api/orders/:id/pay`, `/stripe-session`, `/stripe-confirm`, `POST /api/webhooks/stripe` | Order page payment form | places an order, holds stock, handles declines and outages, then accepts payment |
| REQ-10 | Sellers see orders to ship with a ship-by date and mark items shipped with a carrier and validated tracking number | `GET /api/seller/orders`, `POST /api/seller/order-items/:id/ship` | Sell > Orders | validates tracking numbers and marks items shipped |
| REQ-11 | Order history and tracking for buyers with a timeline; buyer confirms delivery, or it is confirmed automatically after the transit window | `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/items/:item/delivered` | Orders, Order page | lets the buyer confirm delivery; auto-delivers shipped items |
| REQ-12 | Buyers review a seller once per order after delivery, within the review window; sellers can reply | `POST /api/reviews`, `GET /api/sellers/:id/reviews`, `POST /api/seller/reviews/:id/reply` | Order page review dialog, Shop page, Sell > Reviews | blocks reviews before delivery; review once |
| REQ-13 | Cancellation: buyers cancel inside the cancel window before anything ships and get a full refund; sellers can cancel an item they can't fill with a partial refund; stock is restored | `POST /api/orders/:id/cancel`, `POST /api/seller/order-items/:id/cancel` | Order page, Sell > Orders | refunds a paid order cancelled inside the window and restocks it |
| REQ-14 | Admin listing moderation: search, remove with a required reason (hidden from buyers, order history kept), restore | `GET /api/admin/listings`, `POST .../remove`, `.../restore` | Admin > Listings | requires a reason to remove a listing and hides it from search |
| REQ-15 | Listing review queue: price outliers (vs. the market median) and expensive listings from new sellers wait for admin approval; listing cap for unverified sellers | `POST /api/admin/listings/:id/approve`, `POST /api/admin/sellers/:id/verify` | Admin > Listings (Needs review) | holds price outliers for admin review; approves listings held for review; enforces the minimum price policy |
| REQ-16 | Configurable business policies edited by admins with validation and an audit trail | `GET /api/policies`, `GET /api/admin/policies`, `PUT /api/admin/policies/:key`, `GET /api/admin/audit` | Admin > Policies, Admin > Audit log, public Policies page | validates and applies policy changes immediately |
| REQ-17 | User moderation: suspend and reinstate users; suspended users can't sign in and their listings are hidden; hide abusive reviews | `GET /api/admin/users`, `POST /api/admin/users/:id/status`, `POST /api/admin/reviews/:id/hide` | Admin > Users | suspends users, blocking sign-in and hiding their listings |
| REQ-18 | Analytics for admins (sales, commission, top genres, moderation counts) and sellers (sales, payouts, orders to ship); "only N left" badges driven by the low-stock policy; full-text search of policy text with highlighted matches | `GET /api/admin/dashboard`, `GET /api/seller/dashboard`, `GET /api/admin/policies?q=` | Admin > Overview, Sell > Overview, Policies page | serves marketplace analytics; searches policy text and highlights matches |
| REQ-19 | Automation: want-list alerts when a matching record is listed, notifications for order events, and scheduled jobs (expire unpaid orders, auto-deliver, prune old cart items) | `GET/POST/DELETE /api/want-list`, `GET /api/notifications`, `POST /api/admin/jobs/run` | Account > Want list, notifications bell | notifies a buyer when a matching record is listed; expiry and auto-deliver tests |

## What each role can do

C = create, R = read, U = update, D = delete or deactivate.

| Data | Visitor | Buyer | Seller | Admin |
| --- | --- | --- | --- | --- |
| Listings | R (active only) | R | CRUD own | R all, remove, restore, approve |
| Categories (genres) | R | R | R | C, R |
| Seller profile | R | C (become a seller) | R, U own | R, verify |
| Cart | | CRUD own | CRUD own (not own listings) | |
| Orders | | C, R own, cancel | R items sold, ship, cancel item | R (dashboard) |
| Payments | | C for own orders | R payout amounts | R (dashboard) |
| Reviews | R | C after delivery | R, reply | hide |
| Want list, notifications | | CRUD own | CRUD own | |
| Users | | R, U own profile and addresses | same | R all, suspend, reinstate |
| Business policies | R | R | R | R, U (validated, audited) |
| Audit log | | | | R |

## Choices made where the documents left things open

1. **Condition grades.** The midterm notes the schema used different condition values than the
   proposal. SoundStop uses the Goldmine scale that record collectors already know: M, NM, VG+,
   VG, G+, G, F, P, with separate media and sleeve grades. The "minimum grade" filter uses this order.
2. **Genres are categories.** The existing `categories` and `product_categories` tables (many to
   many) hold genres, so a record can be both Jazz and Soul. Artist and format are dedicated
   columns because they are searched and filtered on every page.
3. **Sign-in.** Email and password sign-in works out of the box so the demo runs on any laptop
   without a Firebase project. Firebase sign-in is built in and turns on when the Firebase
   environment variables are set; the server verifies the ID token either way. This replaces the
   midterm's `POST /api/users` (which trusted a client-supplied Firebase UID) with
   `POST /api/auth/register` and `POST /api/auth/firebase`.
4. **Payments.** The midterm plan was "fake payment processing (Stripe demo)". The app ships a
   simulated processor with Stripe's test card numbers so the demo never depends on a network,
   and real Stripe Checkout in test mode turns on with two keys. `stripe_webhook_events` is used as
   planned, to process each webhook once.
5. **Database for local runs.** Docker Compose with PostgreSQL 17 is the team setup and is
   included. Without `DATABASE_URL`, the server uses PGlite (real PostgreSQL compiled to
   WebAssembly) so `npm start` works with no installs, which fixes the midterm problem of demo
   data not matching across laptops. The same SQL runs on both.
6. **Schema growth.** The midterm's 13 tables are all kept. Six were added for features in the
   next-steps list: `order_events` (timeline), `reviews`, `moderation_actions` (removal reasons and
   audit log), `business_policies`, `notifications` and `want_list`.
7. **Seed data.** A deterministic seed script was added, as the midterm's challenges section
   suggested, so every teammate gets the same data and pagination can be tested with a larger
   dataset.
8. **Front end.** The team's vanilla HTML/CSS/JS approach is kept, with ES modules and no build
   step. Pages are routed by URL hash so every screen and filter state can be linked to.
