CREATE EXTENSION IF NOT EXISTS pgcrypto;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS locations (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  address text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS chambers (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  location_id uuid NOT NULL REFERENCES locations(id),
  code text NOT NULL,
  name text,
  temp_range text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  address_format text,
  location_prefix text,
  layout_config jsonb,
  corridor_config jsonb
);
--> statement-breakpoint
ALTER TABLE chambers
ADD COLUMN IF NOT EXISTS corridor_config jsonb;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS chambers_location_code_unique
ON chambers (location_id, code);
