-- Migration 0008: the spool fields of filament items (AP-32) are unique across all items.
--
-- `nfc_uid` (the UID of the spool's own NFC tag) and `bambu_tray_uuid` (the spool ID of an original Bambu spool as
-- the AMS reports it) live in `items.attributes`, as every attribute does. The Worker normalises both before it writes
-- them (src/shared/inventory/spoolFields.ts) and answers 409 when another item holds the value; these two partial
-- indexes are the backstop for two writes at the same moment, and they make the lookup by tag fast. Items without the
-- key are not indexed. The expressions must stay exactly as written: the lookup queries use the same ones.
--
-- Adds indexes only, deletes nothing. It would fail on a database where two items already share one of the values;
-- before this release no part of the app wrote these keys.

CREATE UNIQUE INDEX idx_items_nfc_uid ON items (json_extract(attributes, '$.nfc_uid'))
  WHERE json_extract(attributes, '$.nfc_uid') IS NOT NULL;

CREATE UNIQUE INDEX idx_items_bambu_tray_uuid ON items (json_extract(attributes, '$.bambu_tray_uuid'))
  WHERE json_extract(attributes, '$.bambu_tray_uuid') IS NOT NULL;
