-- Migration 0006: purchase price in euros. Component: per unit (`unit`), filament: the whole spool (the reference is the
-- attribute `nenngewicht_g`). NULL = unknown. Calculation in src/shared/price.ts.

ALTER TABLE items ADD COLUMN price REAL CHECK (price IS NULL OR price >= 0);
