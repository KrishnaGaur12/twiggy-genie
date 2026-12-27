CREATE TABLE IF NOT EXISTS group_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL,
  invite_hash text UNIQUE NOT NULL, restaurant_id text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 day', order_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id uuid NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL, PRIMARY KEY(group_id,user_id)
);
CREATE TABLE IF NOT EXISTS group_lines (
  group_id uuid NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL, dish_id text NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 50),
  PRIMARY KEY(group_id,user_id,dish_id), FOREIGN KEY(group_id,user_id) REFERENCES group_members(group_id,user_id)
);
