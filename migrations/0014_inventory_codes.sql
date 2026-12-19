-- Inventory codes (the owner's decision of 2026-12-19): every entry gets a short number people read, search and
-- print, `T001` for parts and tools, `F001` for filament, `O001` for locations; after 999 a fourth digit follows
-- (`T1000`). The internal id stays the key (URLs, QR codes), so printed labels keep working.
--
-- A number is never handed out twice: `code_counters` holds the next number per letter and only grows, also
-- after a delete. Triggers give every new row its code (the app, the API with tokens, the import, the seed), and
-- a part that becomes filament (or back) a new one of its new kind. A row inserted with a code keeps it and lifts
-- the counter above it (import and restore of a backup).
--
-- Additive: two columns, one table, indexes and triggers; no row is deleted and no id changes. Existing rows are
-- numbered once: parts and tools by category, name (case-insensitive) and id; filament the same on its own;
-- locations in the order of the location list (as a tree, siblings by name, then id).

CREATE TABLE code_counters (
  prefix TEXT PRIMARY KEY CHECK (prefix IN ('T', 'F', 'O')),
  next   INTEGER NOT NULL CHECK (next >= 1)
);

ALTER TABLE items ADD COLUMN code TEXT
  CHECK (code IS NULL OR (code GLOB '[TF][0-9][0-9][0-9]*' AND substr(code, 2) NOT GLOB '*[^0-9]*'));
ALTER TABLE locations ADD COLUMN code TEXT
  CHECK (code IS NULL OR (code GLOB 'O[0-9][0-9][0-9]*' AND substr(code, 2) NOT GLOB '*[^0-9]*'));

WITH ranked AS (
  SELECT id,
         CASE item_type WHEN 'filament' THEN 'F' ELSE 'T' END AS prefix,
         row_number() OVER (
           PARTITION BY item_type = 'filament'
           ORDER BY category COLLATE NOCASE, name COLLATE NOCASE, id
         ) AS n
  FROM items
)
UPDATE items SET code = (SELECT prefix || printf('%03d', n) FROM ranked WHERE ranked.id = items.id);

-- The same tree order as LOCATION_TREE_CTE in src/worker/services/inventory/common.ts.
WITH RECURSIVE loc_tree(id, depth, sort_key) AS (
    SELECT id, 0, lower(name) || char(2) || printf('%010d', id)
    FROM locations WHERE parent_id IS NULL
  UNION ALL
    SELECT l.id, t.depth + 1, t.sort_key || char(1) || lower(l.name) || char(2) || printf('%010d', l.id)
    FROM locations l JOIN loc_tree t ON l.parent_id = t.id
    WHERE t.depth < 32
),
ranked AS (
  SELECT l.id, row_number() OVER (ORDER BY t.sort_key IS NULL, t.sort_key, l.id) AS n
  FROM locations l LEFT JOIN loc_tree t ON t.id = l.id
)
UPDATE locations SET code = (SELECT 'O' || printf('%03d', n) FROM ranked WHERE ranked.id = locations.id);

INSERT INTO code_counters (prefix, next) VALUES
  ('T', (SELECT count(*) + 1 FROM items WHERE item_type <> 'filament')),
  ('F', (SELECT count(*) + 1 FROM items WHERE item_type = 'filament')),
  ('O', (SELECT count(*) + 1 FROM locations));

CREATE UNIQUE INDEX idx_items_code ON items(code);
CREATE UNIQUE INDEX idx_locations_code ON locations(code);

-- A new item without a code: the next number of its kind.
CREATE TRIGGER items_code_new AFTER INSERT ON items WHEN NEW.code IS NULL
BEGIN
  UPDATE items SET code = (
    SELECT prefix || printf('%03d', next) FROM code_counters
    WHERE prefix = CASE NEW.item_type WHEN 'filament' THEN 'F' ELSE 'T' END
  ) WHERE id = NEW.id;
  UPDATE code_counters SET next = next + 1
  WHERE prefix = CASE NEW.item_type WHEN 'filament' THEN 'F' ELSE 'T' END;
END;

-- An item inserted with its code (import, restore): the counter stays above it.
CREATE TRIGGER items_code_kept AFTER INSERT ON items WHEN NEW.code IS NOT NULL
BEGIN
  UPDATE code_counters SET next = max(next, CAST(substr(NEW.code, 2) AS INTEGER) + 1)
  WHERE prefix = substr(NEW.code, 1, 1);
END;

-- Part or tool becomes filament or the other way round: a new code of the new kind (the old one is not reused).
CREATE TRIGGER items_code_kind AFTER UPDATE OF item_type ON items
  WHEN (OLD.item_type = 'filament') <> (NEW.item_type = 'filament')
BEGIN
  UPDATE items SET code = (
    SELECT prefix || printf('%03d', next) FROM code_counters
    WHERE prefix = CASE NEW.item_type WHEN 'filament' THEN 'F' ELSE 'T' END
  ) WHERE id = NEW.id;
  UPDATE code_counters SET next = next + 1
  WHERE prefix = CASE NEW.item_type WHEN 'filament' THEN 'F' ELSE 'T' END;
END;

CREATE TRIGGER locations_code_new AFTER INSERT ON locations WHEN NEW.code IS NULL
BEGIN
  UPDATE locations SET code = (SELECT 'O' || printf('%03d', next) FROM code_counters WHERE prefix = 'O')
  WHERE id = NEW.id;
  UPDATE code_counters SET next = next + 1 WHERE prefix = 'O';
END;

CREATE TRIGGER locations_code_kept AFTER INSERT ON locations WHEN NEW.code IS NOT NULL
BEGIN
  UPDATE code_counters SET next = max(next, CAST(substr(NEW.code, 2) AS INTEGER) + 1) WHERE prefix = 'O';
END;
