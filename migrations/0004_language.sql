-- Migration 0004: Mehrsprachigkeit (Englisch, Deutsch).
-- Sprache je Konto; NULL = Standardsprache der Instanz (app.config.ts).
ALTER TABLE users ADD COLUMN language TEXT CHECK (language IN ('en', 'de'));

-- Auswahlwerte mit fester Bedeutung als Code statt als deutscher Text; die App zeigt sie je Sprache an.
UPDATE jobs SET material = 'undecided' WHERE lower(trim(material)) = 'keine ahnung';
UPDATE jobs SET material = 'any' WHERE lower(trim(material)) = 'egal';
UPDATE jobs SET color = 'any' WHERE lower(trim(color)) = 'egal';
