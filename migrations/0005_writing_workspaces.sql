-- 0005 — writing_workspaces, writing_workspace_members
--
-- Source of truth: the lazy ensureSchema() in src/routes/rbac.ts:32-49, copied
-- verbatim. Used by the workspace RBAC routes:
--   :124  JOIN writing_workspace_members m ON m.workspace_id = w.id AND m.user_id = $1
--   :186  INSERT ... ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role
--   :259  DELETE FROM writing_workspace_members WHERE workspace_id = $1 AND user_id = $2

CREATE TABLE IF NOT EXISTS writing_workspaces (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT        NOT NULL,
  owner_id   TEXT        NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS writing_workspace_members (
  workspace_id UUID  NOT NULL REFERENCES writing_workspaces(id) ON DELETE CASCADE,
  user_id      TEXT  NOT NULL,
  role         TEXT  NOT NULL DEFAULT 'editor'
                     CHECK (role IN ('owner','admin','editor','viewer')),
  added_at     TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS writing_workspace_members_user_idx
  ON writing_workspace_members (user_id);
