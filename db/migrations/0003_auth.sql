-- 0003_auth
-- Usuarios, sesiones en servidor y registro de intentos de login.
-- Las contraseñas se guardan solo como hash argon2id; los tokens de sesión solo como SHA-256.

CREATE TABLE users (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username             TEXT NOT NULL CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
  display_name         TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  password_hash        TEXT NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  role                 TEXT NOT NULL CHECK (role IN ('ADMIN', 'ATTENTION', 'KITCHEN')),
  is_active            BOOLEAN NOT NULL DEFAULT true,
  last_login_at        TIMESTAMPTZ,
  password_changed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_username_key ON users (username);

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Los usuarios se desactivan, no se borran (preserva auditoría e historial).
REVOKE DELETE ON users FROM rotiseria_app_rw;

-- id = SHA-256 (hex) del token enviado en la cookie. El token en claro nunca se guarda.
CREATE TABLE sessions (
  id                  TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
  user_id             BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Vencimiento por inactividad (se extiende con el uso).
  expires_at          TIMESTAMPTZ NOT NULL,
  -- Vencimiento absoluto (no se extiende).
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  last_used_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent          TEXT CHECK (length(user_agent) <= 300),
  ip                  TEXT CHECK (length(ip) <= 64),
  CHECK (expires_at <= absolute_expires_at)
);

CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

-- Respaldo del rate limit de login cuando Redis no está disponible, y registro de intentos.
CREATE TABLE login_attempts (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username    TEXT NOT NULL CHECK (length(username) <= 64),
  ip          TEXT NOT NULL CHECK (length(ip) <= 64),
  succeeded   BOOLEAN NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX login_attempts_username_idx ON login_attempts (username, created_at DESC);
CREATE INDEX login_attempts_ip_idx ON login_attempts (ip, created_at DESC);

-- La auditoría ya puede referenciar al actor.
ALTER TABLE audit_log
  ADD CONSTRAINT audit_log_actor_user_id_fkey
  FOREIGN KEY (actor_user_id) REFERENCES users (id);
