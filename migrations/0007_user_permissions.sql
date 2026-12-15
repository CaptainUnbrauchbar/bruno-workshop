-- Migration 0007: permissions per person beyond the role (src/shared/permissions.ts).
-- Admins have every permission without a row here. Codes:
--   inventory.part, inventory.filament  read the items of that kind (read-only)
--   api_tokens                          create personal API tokens
CREATE TABLE user_permissions (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN ('inventory.part', 'inventory.filament', 'api_tokens')),
  PRIMARY KEY (user_id, permission)
) WITHOUT ROWID;

-- Creating API tokens becomes a permission of its own that nobody but the admins has to begin with: the tokens of
-- everybody else are deleted (decided by the maintainer on 2026-12-15).
DELETE FROM api_tokens WHERE user_id IN (SELECT id FROM users WHERE role <> 'admin');
