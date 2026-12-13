-- Migration 0002: geschätzter Bestand für Teile, die nicht gezählt werden (z. B. Schrauben).
-- NULL = gezählt (quantity gilt), sonst Füllstand 'low' | 'medium' | 'high' (UI: Wenig / Mittel / Viel).
-- Nur für Bauteile; Filament wird gewogen.

ALTER TABLE items ADD COLUMN stock_level TEXT
  CHECK (stock_level IS NULL OR (stock_level IN ('low', 'medium', 'high') AND item_type = 'part'));
