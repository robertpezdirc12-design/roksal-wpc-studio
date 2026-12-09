-- Roksal WPC Studio – shema baze (Postgres 15+, Neon/EU regija)
-- Večuporabniška infrastruktura: organizacije, vloge, projekti, revizije, audit log,
-- ceniki z veljavnostjo in katalog profilov (namesto cen v kodi).
-- Produkcija zahteva centralni PostgreSQL; lokalni način je namenjen razvoju/testom.

CREATE TABLE IF NOT EXISTS organizations (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Privzeta organizacija, da vpis projektov (org_id = 'default') nikoli ne pade na tujem ključu
INSERT INTO organizations (id, name)
VALUES ('default', 'Roksal d.o.o.')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login    TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS memberships (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id        TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT 'monter',  -- upravitelj | monter | stranka
  PRIMARY KEY (user_id, org_id)
);

CREATE TABLE IF NOT EXISTS projects (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  number        TEXT NOT NULL DEFAULT '',
  state_json    JSONB NOT NULL,          -- vitko stanje (brez models – regenerabilni)
  schema_ver    INTEGER NOT NULL DEFAULT 2,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    TEXT REFERENCES users(id),
  deleted       BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS projects_org_idx ON projects(org_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS revisions (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  rev           TEXT NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  state_json    JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by    TEXT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS revisions_project_idx ON revisions(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id            BIGSERIAL PRIMARY KEY,
  org_id        TEXT,
  user_id       TEXT,
  action        TEXT NOT NULL,           -- npr. project.update, revision.create, export.pdf
  object        TEXT NOT NULL DEFAULT '',
  detail        JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_org_idx ON audit_log(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS price_lists (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  valid_from    DATE NOT NULL,
  valid_to      DATE,
  currency      TEXT NOT NULL DEFAULT 'EUR',
  rows          JSONB NOT NULL,          -- [{profileId, cena, enota}]
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  id            TEXT PRIMARY KEY,        -- npr. wpc-deska-21x140
  name          TEXT NOT NULL,
  spec          TEXT NOT NULL DEFAULT '',
  kind          TEXT NOT NULL DEFAULT 'board',
  kg_per_m      NUMERIC NOT NULL DEFAULT 0,
  stock_len     NUMERIC NOT NULL DEFAULT 5800,
  note          TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS shares (
  token         TEXT PRIMARY KEY,        -- podpisan naključni žeton
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked       BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Portalni zapisi za 3 ločene dostope (povpraševanja strank, delovni nalogi monterjev brez cen, podpisane ponudbe)
CREATE TABLE IF NOT EXISTS portal_records (
  key           TEXT PRIMARY KEY,        -- npr. inq_POV-..., wo_DN-..., share_sh-...
  kind          TEXT NOT NULL,           -- inquiry | workorder | share
  owner_ref     TEXT NOT NULL DEFAULT '',-- preverjen e-naslov stranke ali ime monterja
  payload       JSONB NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS portal_records_kind_idx ON portal_records(kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS portal_records_owner_idx ON portal_records(owner_ref, updated_at DESC);

-- Sled enkratnega uvoza stare KV evidence v centralni PostgreSQL.
CREATE TABLE IF NOT EXISTS portal_migrations (
  name          TEXT PRIMARY KEY,
  completed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Skupni števec omejevanja zahtevkov (portal + prijave). Uporablja se, kadar KV/Upstash
-- ni nastavljen; omogoča trajno in med instancami skupno omejevanje v produkciji.
CREATE TABLE IF NOT EXISTS portal_rate_limits (
  bucket_key    TEXT PRIMARY KEY,        -- npr. roksal:rl:store:pub:<minuta>:<hash IP>
  hits          INTEGER NOT NULL DEFAULT 0,
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_rate_limits_expiry_idx ON portal_rate_limits(expires_at);

-- Preklic sej (odjava / razveljavitev ukradenega žetona) brez KV/Upstash.
-- Hrani samo SHA-256 odtis žetona, nikoli žetona samega.
CREATE TABLE IF NOT EXISTS portal_revoked_sessions (
  token_hash    TEXT PRIMARY KEY,
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_revoked_sessions_expiry_idx ON portal_revoked_sessions(expires_at);
