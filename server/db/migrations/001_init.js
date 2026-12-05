// Migration 001 — core marketplace schema.
// Kept as a JS module (not a .sql file) so the same migration runs in Node
// (PostgreSQL or embedded PGlite) and in the in-browser preview build.
//
// Conventions
//  - Money is stored in integer cents (team decision from the midterm report).
//  - Order items snapshot product + seller details so order history survives
//    listing edits and removals.
//  - Listings are never hard-deleted once they have been ordered; removal is a
//    status change with a saved reason (admin moderation requirement).

export default /* sql */ `
CREATE TYPE user_role       AS ENUM ('buyer', 'seller', 'admin');
CREATE TYPE user_status     AS ENUM ('active', 'suspended');
CREATE TYPE media_format    AS ENUM ('vinyl', 'cd', 'cassette');
CREATE TYPE condition_grade AS ENUM ('M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P');
CREATE TYPE listing_status  AS ENUM ('active', 'pending_review', 'sold_out', 'inactive', 'removed');
CREATE TYPE order_status    AS ENUM ('pending_payment', 'paid', 'in_fulfillment', 'completed', 'cancelled', 'expired');
CREATE TYPE item_status     AS ENUM ('pending', 'shipped', 'delivered', 'cancelled');
CREATE TYPE payment_status  AS ENUM ('pending', 'succeeded', 'failed', 'refunded');

-- ── Accounts ────────────────────────────────────────────────────────────────
CREATE TABLE users (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email            TEXT NOT NULL,
  password_hash    TEXT,
  firebase_uid     TEXT UNIQUE,
  display_name     TEXT NOT NULL,
  role             user_role   NOT NULL DEFAULT 'buyer',
  status           user_status NOT NULL DEFAULT 'active',
  suspended_reason TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at    TIMESTAMPTZ,
  CONSTRAINT users_auth_present CHECK (password_hash IS NOT NULL OR firebase_uid IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));

CREATE TABLE addresses (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  full_name   TEXT NOT NULL,
  line1       TEXT NOT NULL,
  line2       TEXT,
  city        TEXT NOT NULL,
  state       CHAR(2) NOT NULL,
  postal_code TEXT NOT NULL,
  country     CHAR(2) NOT NULL DEFAULT 'US',
  is_default  BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX addresses_user_idx ON addresses (user_id);
CREATE UNIQUE INDEX addresses_one_default ON addresses (user_id) WHERE is_default;

CREATE TABLE seller_profiles (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  shop_name        TEXT NOT NULL,
  bio              TEXT,
  ships_from_state CHAR(2) NOT NULL,
  handling_days    INTEGER NOT NULL DEFAULT 2 CHECK (handling_days BETWEEN 1 AND 10),
  verified         BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX seller_profiles_shop_lower_idx ON seller_profiles (lower(shop_name));

-- ── Catalog ─────────────────────────────────────────────────────────────────
CREATE TABLE categories (
  id        INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      TEXT NOT NULL UNIQUE,
  slug      TEXT NOT NULL UNIQUE,
  parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE products (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_id        INTEGER NOT NULL REFERENCES seller_profiles(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  artist           TEXT NOT NULL,
  format           media_format NOT NULL,
  media_condition  condition_grade NOT NULL,
  sleeve_condition condition_grade,
  release_year     INTEGER CHECK (release_year BETWEEN 1900 AND 2100),
  label            TEXT,
  catalog_number   TEXT,
  barcode          TEXT,
  mbid             TEXT,
  description      TEXT,
  cover_url        TEXT,
  price_cents      INTEGER NOT NULL CHECK (price_cents > 0),
  quantity         INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  status           listing_status NOT NULL DEFAULT 'active',
  flag_reason      TEXT,
  removal_reason   TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  search           tsvector GENERATED ALWAYS AS (
                     setweight(to_tsvector('simple', coalesce(artist, '')), 'A') ||
                     setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
                     setweight(to_tsvector('simple', coalesce(label, '') || ' ' || coalesce(catalog_number, '') || ' ' || coalesce(barcode, '')), 'B') ||
                     setweight(to_tsvector('english', coalesce(description, '')), 'C')
                   ) STORED
);
CREATE INDEX products_search_idx ON products USING GIN (search);
CREATE INDEX products_browse_idx ON products (status, created_at DESC);
CREATE INDEX products_seller_idx ON products (seller_id);
CREATE INDEX products_match_idx  ON products (lower(artist), lower(title), format);

CREATE TABLE product_categories (
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, category_id)
);

CREATE TABLE product_images (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  position   INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX product_images_one_primary ON product_images (product_id) WHERE is_primary;

-- ── Shopping ────────────────────────────────────────────────────────────────
CREATE TABLE carts (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'abandoned')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX carts_one_active ON carts (user_id) WHERE status = 'active';

CREATE TABLE cart_items (
  id                 INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cart_id            INTEGER NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id         INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity           INTEGER NOT NULL CHECK (quantity > 0),
  price_cents_at_add INTEGER NOT NULL,
  added_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cart_id, product_id)
);

-- ── Orders and payments ─────────────────────────────────────────────────────
CREATE TABLE orders (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_number   TEXT NOT NULL UNIQUE,
  buyer_id       INTEGER NOT NULL REFERENCES users(id),
  status         order_status NOT NULL DEFAULT 'pending_payment',
  subtotal_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  tax_cents      INTEGER NOT NULL,
  total_cents    INTEGER NOT NULL,
  tax_rate_pct   REAL NOT NULL DEFAULT 0,
  ship_to        JSONB NOT NULL,
  payment_due_at TIMESTAMPTZ,
  paid_at        TIMESTAMPTZ,
  cancelled_at   TIMESTAMPTZ,
  cancel_reason  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX orders_buyer_idx ON orders (buyer_id, created_at DESC);
CREATE INDEX orders_status_idx ON orders (status);

CREATE TABLE order_items (
  id                   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id             INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id           INTEGER REFERENCES products(id) ON DELETE SET NULL,
  seller_id            INTEGER NOT NULL REFERENCES seller_profiles(id),
  title_snapshot       TEXT NOT NULL,
  artist_snapshot      TEXT NOT NULL,
  format_snapshot      media_format NOT NULL,
  condition_snapshot   condition_grade NOT NULL,
  seller_name_snapshot TEXT NOT NULL,
  unit_price_cents     INTEGER NOT NULL,
  quantity             INTEGER NOT NULL CHECK (quantity > 0),
  shipping_cents       INTEGER NOT NULL DEFAULT 0,
  commission_cents     INTEGER NOT NULL DEFAULT 0,
  status               item_status NOT NULL DEFAULT 'pending',
  carrier              TEXT,
  tracking_number      TEXT,
  shipped_at           TIMESTAMPTZ,
  delivered_at         TIMESTAMPTZ,
  cancelled_at         TIMESTAMPTZ,
  cancel_reason        TEXT
);
CREATE INDEX order_items_order_idx ON order_items (order_id);
CREATE INDEX order_items_seller_idx ON order_items (seller_id, status);

CREATE TABLE payments (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id       INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider       TEXT NOT NULL CHECK (provider IN ('simulated', 'stripe')),
  kind           TEXT NOT NULL DEFAULT 'charge' CHECK (kind IN ('charge', 'refund')),
  provider_ref   TEXT,
  amount_cents   INTEGER NOT NULL,
  status         payment_status NOT NULL DEFAULT 'pending',
  card_brand     TEXT,
  card_last4     TEXT,
  failure_reason TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payments_order_idx ON payments (order_id);

CREATE TABLE stripe_webhook_events (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  payload     JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE order_events (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id INTEGER REFERENCES order_items(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,
  message       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_events_order_idx ON order_events (order_id, created_at);

-- ── Trust and safety ────────────────────────────────────────────────────────
CREATE TABLE reviews (
  id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  seller_id    INTEGER NOT NULL REFERENCES seller_profiles(id) ON DELETE CASCADE,
  buyer_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating       INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment      TEXT NOT NULL,
  seller_reply TEXT,
  is_hidden    BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, seller_id)
);
CREATE INDEX reviews_seller_idx ON reviews (seller_id, created_at DESC);

CREATE TABLE moderation_actions (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id    INTEGER REFERENCES users(id),
  target_type TEXT NOT NULL CHECK (target_type IN ('product', 'user', 'review', 'policy')),
  target_id   TEXT NOT NULL,
  action      TEXT NOT NULL,
  reason      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX moderation_actions_created_idx ON moderation_actions (created_at DESC);

-- ── Business policies (adjustable by admins at runtime) ─────────────────────
CREATE TABLE business_policies (
  key         TEXT PRIMARY KEY,
  category    TEXT NOT NULL,
  label       TEXT NOT NULL,
  description TEXT NOT NULL,
  value_type  TEXT NOT NULL CHECK (value_type IN ('integer', 'number', 'money', 'json', 'boolean')),
  value       JSONB NOT NULL,
  constraints JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  INTEGER REFERENCES users(id),
  search      tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('english', coalesce(label, '')), 'A') ||
                setweight(to_tsvector('english', coalesce(category, '')), 'B') ||
                setweight(to_tsvector('english', coalesce(description, '')), 'C')
              ) STORED
);
CREATE INDEX business_policies_search_idx ON business_policies USING GIN (search);

-- ── Engagement ──────────────────────────────────────────────────────────────
CREATE TABLE notifications (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE want_list (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query            TEXT NOT NULL,
  format           media_format,
  max_price_cents  INTEGER,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_matched_at  TIMESTAMPTZ
);
CREATE INDEX want_list_user_idx ON want_list (user_id);
`;
