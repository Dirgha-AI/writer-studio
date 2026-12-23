-- 0001 — profiles and billing_transactions
--
-- Neither table is created anywhere in src/. Both are assumed by the credit
-- service and the workspace RBAC routes.
--
-- Derivation:
--   src/services/credits.ts:12,36   UPDATE profiles SET ai_credits = ai_credits ± $2, updated_at = NOW() WHERE id = $1 RETURNING ai_credits
--   src/services/credits.ts:55      SELECT ai_credits FROM profiles WHERE id = $1
--   src/services/writer-context-builder.ts:251  SELECT metadata FROM profiles WHERE id = $1
--   src/routes/rbac.ts:174          SELECT id FROM profiles WHERE LOWER(email) = $1
--   src/routes/rbac.ts:218          SELECT p.email, p.full_name, p.avatar_url ... LEFT JOIN profiles p ON p.id = m.user_id
--
-- profiles.id is TEXT, not UUID: rbac joins `profiles p ON p.id = m.user_id`
-- where writing_workspace_members.user_id is TEXT. A UUID column there fails
-- with "operator does not exist: uuid = text". Story tables declare user_id as
-- UUID instead — that split is real and is documented in docs/schema-map.md.
--
-- billing_transactions.id is BIGSERIAL because no query reads it; amount is
-- signed (usage rows are negative) as src/services/credits.ts:25 passes -amount.

CREATE TABLE IF NOT EXISTS profiles (
  id         TEXT PRIMARY KEY,
  email      TEXT,
  full_name  TEXT,
  avatar_url TEXT,
  ai_credits INTEGER NOT NULL DEFAULT 0,
  metadata   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- rbac.ts:174 looks users up case-insensitively; not unique because nothing in
-- the code relies on uniqueness and two rows must not break signup elsewhere.
CREATE INDEX IF NOT EXISTS profiles_email_lower_idx ON profiles (LOWER(email));

CREATE TABLE IF NOT EXISTS billing_transactions (
  id            BIGSERIAL PRIMARY KEY,
  user_id       TEXT NOT NULL,
  amount        INTEGER NOT NULL,
  type          TEXT NOT NULL,
  description   TEXT,
  balance_after INTEGER,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS billing_transactions_user_created_idx
  ON billing_transactions (user_id, created_at DESC);
