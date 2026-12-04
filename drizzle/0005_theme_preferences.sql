ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "glass_theme" boolean DEFAULT false NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "background" jsonb;
