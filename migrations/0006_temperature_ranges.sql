-- Migration 0006: nozzle and bed temperature of a filament become ranges (230–250 °C).
--
-- 1. Category fields: every field with the key temp_duese or temp_bett and the kind "number" gets the kind "range".
--    The fields are rebuilt in their original order (json_each lists an array in order, json_group_array keeps the
--    order it is fed). json_set only replaces the value of "kind" and so keeps the key order inside each field, and
--    key, label, unit and all other fields stay as they are.
-- 2. Items: a numeric value of temp_duese / temp_bett becomes the canonical text of a range: 240 → "240",
--    240.5 → "240.5" (never "240.0"). Ranges are stored as "230–250" (en dash) or "240" when both ends are equal.
--
-- Runs again without effect: converted fields are no longer "number", converted values are no longer numbers.
-- Rows that are not valid JSON (entered by hand) are left alone instead of failing the migration.

UPDATE categories SET fields = (
  SELECT json_group_array(
    json(CASE
      WHEN je.type = 'object'
       AND json_extract(je.value, '$.key') IN ('temp_duese', 'temp_bett')
       AND json_extract(je.value, '$.kind') = 'number'
      THEN json_set(je.value, '$.kind', 'range')
      ELSE je.value
    END)
  )
  FROM json_each(categories.fields) AS je
)
WHERE CASE
  WHEN json_valid(fields) THEN
    CASE WHEN json_type(fields) = 'array' THEN
      EXISTS (
        SELECT 1 FROM json_each(categories.fields) AS je
        WHERE je.type = 'object'
          AND json_extract(je.value, '$.key') IN ('temp_duese', 'temp_bett')
          AND json_extract(je.value, '$.kind') = 'number'
      )
    ELSE 0 END
  ELSE 0
END;

UPDATE items SET attributes = json_set(
  attributes, '$.temp_duese',
  CASE WHEN json_extract(attributes, '$.temp_duese') = CAST(json_extract(attributes, '$.temp_duese') AS INTEGER)
       THEN CAST(CAST(json_extract(attributes, '$.temp_duese') AS INTEGER) AS TEXT)
       ELSE CAST(json_extract(attributes, '$.temp_duese') AS TEXT) END)
WHERE CASE WHEN json_valid(attributes) THEN json_type(attributes, '$.temp_duese') ELSE NULL END IN ('integer', 'real');

UPDATE items SET attributes = json_set(
  attributes, '$.temp_bett',
  CASE WHEN json_extract(attributes, '$.temp_bett') = CAST(json_extract(attributes, '$.temp_bett') AS INTEGER)
       THEN CAST(CAST(json_extract(attributes, '$.temp_bett') AS INTEGER) AS TEXT)
       ELSE CAST(json_extract(attributes, '$.temp_bett') AS TEXT) END)
WHERE CASE WHEN json_valid(attributes) THEN json_type(attributes, '$.temp_bett') ELSE NULL END IN ('integer', 'real');
