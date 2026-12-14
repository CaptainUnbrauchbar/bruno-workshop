-- Migration 0007: field "Zusatz" for filament (product line such as Basic, Texture, Lite). The name of a filament
-- is built from material, Zusatz and colour (`filamentName` in src/shared/filament.ts), e.g. "PLA Basic Weiß".
-- Also the material suggestions "PLA Matte" and "PETG Matte". Changes only the category "Filament" and adds
-- only what is still missing there: fields adjusted in the app are kept.

-- Insert Zusatz right after material (without a material field: at the end).
UPDATE categories
SET fields = (
      SELECT json_group_array(json(f.value))
      FROM (
        SELECT e.value AS value, CAST(e.key AS REAL) AS pos FROM json_each(categories.fields) AS e
        UNION ALL
        SELECT json_object('key', 'zusatz', 'label', 'Zusatz', 'kind', 'text'),
               coalesce((SELECT m.key + 0.5 FROM json_each(categories.fields) AS m
                         WHERE json_extract(m.value, '$.key') = 'material'),
                        json_array_length(categories.fields))
        ORDER BY pos
      ) AS f
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE name = 'Filament' AND item_type = 'filament'
  AND NOT EXISTS (SELECT 1 FROM json_each(categories.fields) AS z WHERE json_extract(z.value, '$.key') = 'zusatz');

-- "PLA Matte" after "PLA", "PETG Matte" after "PETG" (if the base is missing: at the end).
UPDATE categories
SET fields = json_set(categories.fields, m.path, json(m.options)),
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM (
  SELECT c.id AS category_id,
         '$[' || f.key || '].options' AS path,
         json_array_length(f.value, '$.options') AS old_count,
         (SELECT json_group_array(o.value)
          FROM (
            SELECT e.value AS value, CAST(e.key AS REAL) AS pos FROM json_each(f.value, '$.options') AS e
            UNION ALL
            SELECT n.value,
                   coalesce((SELECT b.key + 0.5 FROM json_each(f.value, '$.options') AS b WHERE b.value = n.base),
                            1e9 + n.ord)
            FROM (SELECT 'PLA Matte' AS value, 'PLA' AS base, 1 AS ord
                  UNION ALL SELECT 'PETG Matte', 'PETG', 2) AS n
            WHERE NOT EXISTS (SELECT 1 FROM json_each(f.value, '$.options') AS x WHERE x.value = n.value)
            ORDER BY pos
          ) AS o) AS options
  FROM categories AS c, json_each(c.fields) AS f
  WHERE c.name = 'Filament' AND c.item_type = 'filament'
    AND json_extract(f.value, '$.key') = 'material' AND json_type(f.value, '$.options') = 'array'
) AS m
WHERE categories.id = m.category_id AND json_array_length(m.options) > m.old_count;
