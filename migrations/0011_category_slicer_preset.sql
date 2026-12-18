-- Migration 0011: the OrcaSlicer filament preset of a filament category (to-do inventory-orca-preset-name).
--
-- A filament category stands for a filament type (for example all spools of one third-party PETG); its
-- `slicer_preset` is the name of the owner's OrcaSlicer filament preset for those spools, entered once per type.
-- Items read it as their derived field `slicer_preset`, and the bridge passes it on per AMS slot so that the
-- OrcaSlicer plug-in can select that preset. NULL = none (Bambu spools are matched through their filament ID).
-- Free text as OrcaSlicer names it, trimmed; the Worker allows it on filament categories only.
--
-- Numbered 0011 because 0010 is taken by another pending change (the bridge inbox); the two are independent.

ALTER TABLE categories ADD COLUMN slicer_preset TEXT;
