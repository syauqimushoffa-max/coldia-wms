CREATE TABLE IF NOT EXISTS "profile_locations" (
	"profile_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	CONSTRAINT "profile_locations_profile_id_location_id_pk" PRIMARY KEY("profile_id","location_id")
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_locations_profile_id_location_id_pk') THEN
    ALTER TABLE "profile_locations" ADD CONSTRAINT "profile_locations_profile_id_location_id_pk" PRIMARY KEY ("profile_id","location_id");
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_locations_profile_id_profiles_id_fk') THEN
    ALTER TABLE "profile_locations" ADD CONSTRAINT "profile_locations_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_locations_location_id_locations_id_fk') THEN
    ALTER TABLE "profile_locations" ADD CONSTRAINT "profile_locations_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
INSERT INTO "profile_locations" ("profile_id", "location_id")
SELECT "id", "location_id" FROM "profiles"
WHERE "location_id" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "locations" WHERE "locations"."id" = "profiles"."location_id")
ON CONFLICT DO NOTHING;
