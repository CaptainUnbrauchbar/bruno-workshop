-- Migration 0019: slicing of 3MF projects (docs/SLICING_3MF.md in the umbrella repo). Additive: one column.
--
-- plate   the plate of the project a slicing is for; NULL for an STL. The latest result counts per request, file and
--         plate: slicing plate 2 never replaces the result of plate 1. Compared with `IS`, so that NULL is one value.
--
-- What was asked for and what came of it stay in the JSON columns of migration 0016, which grow:
--   params_json   plate; `filament` for everything or `filaments` with one per colour of the project
--   result_json   filaments (colours, spool, material, grams with the purged part) and filament_changes

ALTER TABLE request_slicings ADD COLUMN plate INTEGER;
