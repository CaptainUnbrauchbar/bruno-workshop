-- Migration 0002: estimated stock for items that are not counted (e.g. screws).
-- NULL = counted (quantity applies), otherwise fill level 'low' | 'medium' | 'high' (UI: Wenig / Mittel / Viel).
-- Components only; filament is weighed.

ALTER TABLE items ADD COLUMN stock_level TEXT
  CHECK (stock_level IS NULL OR (stock_level IN ('low', 'medium', 'high') AND item_type = 'part'));
