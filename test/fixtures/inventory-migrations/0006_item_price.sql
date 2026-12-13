-- Migration 0006: Kaufpreis in Euro. Bauteil: je Einheit (`unit`), Filament: die ganze Spule (Bezug ist das
-- Attribut `nenngewicht_g`). NULL = unbekannt. Rechnung in src/shared/price.ts.

ALTER TABLE items ADD COLUMN price REAL CHECK (price IS NULL OR price >= 0);
