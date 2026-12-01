-- 0001_core_base
-- Base común: rol de permisos de la aplicación, privilegios por defecto,
-- función de updated_at y auditoría genérica.
-- Se ejecuta con el rol dueño dentro de una transacción (sin BEGIN/COMMIT aquí).

-- Rol sin login que agrupa los permisos DML de la aplicación.
-- El rol de login (APP_DB_USER) lo crea `migrate.sh` y se le otorga este rol.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rotiseria_app_rw') THEN
    CREATE ROLE rotiseria_app_rw NOLOGIN;
  END IF;
END $$;

-- Nadie fuera del dueño puede crear objetos en el esquema public.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO rotiseria_app_rw;

-- Todo lo que cree el dueño a partir de ahora queda disponible para la app (solo DML).
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rotiseria_app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO rotiseria_app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO rotiseria_app_rw;

-- Panel y bot leen el historial para comprobar la versión del esquema; no lo modifican.
GRANT SELECT ON schema_migrations TO rotiseria_app_rw;

-- Mantiene updated_at en cada UPDATE.
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Auditoría genérica de acciones (cambios de configuración, usuarios, precios, etc.).
-- Nunca guardar contraseñas, tokens ni datos personales innecesarios en before_data/after_data.
-- actor_user_id referenciará a users(id) cuando exista (0003_auth agrega la FK).
CREATE TABLE audit_log (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id BIGINT,
  actor_type    TEXT NOT NULL DEFAULT 'USER'
                CHECK (actor_type IN ('USER', 'SYSTEM', 'BOT')),
  action        TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 100),
  entity_type   TEXT NOT NULL CHECK (length(entity_type) BETWEEN 1 AND 100),
  entity_id     TEXT,
  before_data   JSONB,
  after_data    JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, created_at DESC);
CREATE INDEX audit_log_created_at_idx ON audit_log (created_at DESC);

-- La auditoría es de solo agregado para la aplicación.
REVOKE UPDATE, DELETE ON audit_log FROM rotiseria_app_rw;
