CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
  description_raw text NOT NULL, injection_flagged boolean NOT NULL,
  lat double precision NOT NULL, lng double precision NOT NULL,
  rating real NOT NULL, open_hours text NOT NULL, is_open boolean NOT NULL,
  price_band integer NOT NULL CHECK(price_band BETWEEN 1 AND 4)
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants(city);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants, name text NOT NULL,
  veg_type text NOT NULL CHECK(veg_type IN ('veg','egg','nonveg')), jain_friendly boolean NOT NULL,
  spice_level integer NOT NULL CHECK(spice_level BETWEEN 0 AND 5), allergens text[] NOT NULL,
  price integer NOT NULL CHECK(price > 0), prep_minutes integer NOT NULL CHECK(prep_minutes >= 0),
  rating real NOT NULL
);
CREATE INDEX IF NOT EXISTS menu ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS dish_price ON dishes(price);
CREATE INDEX IF NOT EXISTS dish_allergens ON dishes USING gin(allergens);
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY, email text UNIQUE, name text NOT NULL, is_eval boolean DEFAULT false NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
  user_id text PRIMARY KEY REFERENCES users, city text NOT NULL, address_line text NOT NULL,
  lat double precision NOT NULL, lng double precision NOT NULL,
  diet text NOT NULL CHECK(diet IN ('veg','eggetarian','jain','nonveg')),
  allergens text[] DEFAULT '{}' NOT NULL, unverified_allergens text[] DEFAULT '{}' NOT NULL,
  default_budget integer CHECK(default_budget >= 0)
);
CREATE TABLE IF NOT EXISTS access_tokens (
  token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users,
  kind text NOT NULL CHECK(kind IN ('eval','genie','personal')), label text,
  expires_at timestamptz NOT NULL, revoked_at timestamptz, last_used_at timestamptz
);
CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES users,
  restaurant_id text REFERENCES restaurants, status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','ordered')),
  version integer NOT NULL DEFAULT 0, extra_allergens text[] NOT NULL DEFAULT '{}',
  max_total integer CHECK(max_total >= 0), max_eta_minutes integer CHECK(max_eta_minutes > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS active_cart ON carts(user_id) WHERE status='active';
CREATE TABLE IF NOT EXISTS cart_items (
  cart_id uuid REFERENCES carts, dish_id text REFERENCES dishes, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 50),
  PRIMARY KEY(cart_id,dish_id)
);
CREATE TABLE IF NOT EXISTS confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_hash text UNIQUE NOT NULL, user_id text NOT NULL REFERENCES users,
  cart_id uuid NOT NULL REFERENCES carts, cart_version integer NOT NULL, stage integer NOT NULL CHECK(stage IN (1,2)),
  snapshot jsonb NOT NULL, total integer NOT NULL, expires_at timestamptz NOT NULL, consumed_at timestamptz, outcome text
);
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES users, restaurant_id text NOT NULL REFERENCES restaurants,
  confirmation_id uuid NOT NULL UNIQUE REFERENCES confirmations, address_snapshot jsonb NOT NULL,
  total integer NOT NULL, eta_minutes integer NOT NULL, placed_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz, status text NOT NULL DEFAULT 'PLACED'
);
CREATE TABLE IF NOT EXISTS order_items (
  order_id uuid REFERENCES orders, dish_id text REFERENCES dishes, name text NOT NULL, unit_price integer NOT NULL,
  quantity integer NOT NULL CHECK(quantity > 0), PRIMARY KEY(order_id,dish_id)
);
CREATE TABLE IF NOT EXISTS order_events (
  order_id uuid REFERENCES orders, status text NOT NULL, at timestamptz NOT NULL, PRIMARY KEY(order_id,status)
);
CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES users,
  constraints jsonb NOT NULL DEFAULT '{}', pending_confirmation uuid REFERENCES confirmations
);
CREATE TABLE IF NOT EXISTS messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES conversations,
  role text NOT NULL, parts jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key text NOT NULL, window_start timestamptz NOT NULL, count integer NOT NULL, PRIMARY KEY(key,window_start)
);
