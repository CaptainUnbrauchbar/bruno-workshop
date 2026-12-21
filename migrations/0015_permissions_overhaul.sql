-- Migration 0015: the permissions overhaul (owner's decision of 2026-12-21; src/shared/permissions.ts). New codes:
--   jobs.3d, jobs.paper   create print requests for that printer (until now everybody could)
--   queue.position        see on one's own waiting request how many requests are ahead
--   camera.own            see the camera on one's own request while it prints and shortly after
--   camera.always         see the live camera any time; implies camera.own (in the checks, not in the rows)
--   slicing.own           slice one's own 3D requests in the app
-- Operating the printer stays with the admins and is no permission.
--
-- Additive: the table is rebuilt only to widen its CHECK; every existing row is kept. Every non-admin gets the
-- four defaults of new accounts (jobs.3d, jobs.paper, queue.position, camera.own), so nobody loses the right to
-- request; nothing is deleted.

CREATE TABLE user_permissions_new (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN (
    'jobs.3d', 'jobs.paper', 'queue.position', 'camera.own', 'camera.always', 'slicing.own',
    'inventory.part', 'inventory.filament', 'inventory.tool', 'api_tokens'
  )),
  PRIMARY KEY (user_id, permission)
) WITHOUT ROWID;

INSERT INTO user_permissions_new (user_id, permission)
  SELECT user_id, permission FROM user_permissions;

DROP TABLE user_permissions;
ALTER TABLE user_permissions_new RENAME TO user_permissions;

INSERT OR IGNORE INTO user_permissions (user_id, permission)
  SELECT u.id, d.permission
  FROM users u,
       (SELECT 'jobs.3d' AS permission UNION ALL SELECT 'jobs.paper' UNION ALL SELECT 'queue.position'
        UNION ALL SELECT 'camera.own') d
  WHERE u.role <> 'admin';
