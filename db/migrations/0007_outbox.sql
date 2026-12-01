-- 0007_outbox
-- Outbox transaccional: cada operación de negocio que debe producir un efecto externo
-- (aviso por WhatsApp, integraciones) inserta su evento en la MISMA transacción.
-- Un despachador los publica en Redis Streams; si Redis no está, quedan PENDING.
-- `outbound_messages` se crea junto con la mensajería (0008).

CREATE TABLE outbox_events (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type       TEXT NOT NULL CHECK (event_type ~ '^[a-z]+(\.[a-z_]+)+$'),
  aggregate_type   TEXT NOT NULL CHECK (aggregate_type ~ '^[a-z_]+$'),
  aggregate_id     BIGINT NOT NULL,
  -- Solo identificadores y estados: el consumidor lee los datos personales desde la base.
  payload          JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object'),
  -- Evita eventos duplicados por reintentos (p. ej. "order:15:status:READY").
  idempotency_key  TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  status           TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PUBLISHED', 'FAILED')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at     TIMESTAMPTZ,
  last_error       TEXT CHECK (length(last_error) <= 1000),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX outbox_events_idempotency_key ON outbox_events (idempotency_key);
CREATE INDEX outbox_events_pending_idx ON outbox_events (available_at) WHERE status = 'PENDING';
CREATE INDEX outbox_events_aggregate_idx ON outbox_events (aggregate_type, aggregate_id);

CREATE TRIGGER outbox_events_set_updated_at
  BEFORE UPDATE ON outbox_events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Los eventos no se borran desde la aplicación (trazabilidad); la limpieza será una tarea operativa.
REVOKE DELETE ON outbox_events FROM rotiseria_app_rw;
