ALTER TABLE chambers
ADD COLUMN IF NOT EXISTS corridor_config jsonb;
--> statement-breakpoint
UPDATE chambers
SET corridor_config = layout_config->'corridors'
WHERE corridor_config IS NULL
  AND layout_config IS NOT NULL
  AND layout_config ? 'corridors';
--> statement-breakpoint
UPDATE chambers
SET layout_config = layout_config - 'corridors'
WHERE layout_config IS NOT NULL
  AND layout_config ? 'corridors';
