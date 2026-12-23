CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  restaurant_id text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ordered')),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  extra_allergens text[] NOT NULL DEFAULT '{}',
  max_total integer CHECK (max_total >= 0),
  max_eta_minutes integer CHECK (max_eta_minutes > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS one_active_cart ON carts(user_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS cart_items (
  cart_id uuid REFERENCES carts(id) ON DELETE CASCADE,
  dish_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  PRIMARY KEY (cart_id, dish_id)
);
