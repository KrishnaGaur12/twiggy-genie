CREATE TABLE IF NOT EXISTS confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text UNIQUE NOT NULL,
  user_id text NOT NULL,
  cart_id uuid NOT NULL REFERENCES carts(id),
  cart_version integer NOT NULL,
  stage smallint NOT NULL CHECK (stage IN (1,2)),
  snapshot jsonb NOT NULL,
  total integer NOT NULL CHECK (total > 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  outcome text CHECK (outcome IN ('second_confirmation_required','placed')),
  CHECK ((outcome IS NULL) = (consumed_at IS NULL))
);

CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  restaurant_id text NOT NULL,
  confirmation_id uuid UNIQUE NOT NULL REFERENCES confirmations(id),
  cart_id uuid UNIQUE NOT NULL REFERENCES carts(id),
  address jsonb NOT NULL,
  total integer NOT NULL CHECK (total > 0),
  eta_minutes integer NOT NULL CHECK (eta_minutes > 0),
  placed_at timestamptz NOT NULL,
  cancelled_at timestamptz CHECK (cancelled_at >= placed_at),
  sim_speed double precision NOT NULL CHECK (sim_speed > 0 AND sim_speed < 'Infinity'),
  status text NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED'))
);
CREATE INDEX IF NOT EXISTS latest_order ON orders(user_id, placed_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS order_items (
  order_id uuid REFERENCES orders(id),
  dish_id text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  unit_price integer NOT NULL CHECK (unit_price > 0),
  spice_level integer NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  PRIMARY KEY(order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_events (
  order_id uuid REFERENCES orders(id),
  status text NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  at timestamptz NOT NULL,
  PRIMARY KEY(order_id, status)
);
