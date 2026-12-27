CREATE TABLE IF NOT EXISTS user_profiles (
  user_id uuid PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  city text NOT NULL,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens text[] NOT NULL DEFAULT '{}',
  address_line text NOT NULL,
  default_budget integer CHECK (default_budget >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

