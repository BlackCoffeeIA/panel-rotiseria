-- 0008_messaging
-- WhatsApp: estado de la conexión, conversaciones, mensajes y cola de envíos (outbound_messages).
-- El bot escribe estado, entrantes y resultados de envío; el panel lee, encola mensajes humanos y da órdenes
-- (desconectar / cerrar sesión) mediante requested_action.

-- Fila única con el estado de la conexión de WhatsApp.
CREATE TABLE whatsapp_connection_state (
  id                SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  status            TEXT NOT NULL DEFAULT 'DISCONNECTED'
                    CHECK (status IN ('DISCONNECTED', 'CONNECTING', 'QR_PENDING', 'CONNECTED', 'LOGGED_OUT')),
  -- Número vinculado (E.164) cuando está conectado.
  phone_e164        TEXT CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  -- QR temporal para vincular el teléfono. Se borra al conectar. Nunca se loguea.
  qr                TEXT CHECK (length(qr) <= 2000),
  qr_updated_at     TIMESTAMPTZ,
  last_error        TEXT CHECK (length(last_error) <= 500),
  connected_at      TIMESTAMPTZ,
  -- Orden pendiente del panel para el bot (lo consulta cada ~2 s y la limpia al ejecutarla).
  requested_action  TEXT CHECK (requested_action IN ('LOGOUT', 'RECONNECT')),
  requested_at      TIMESTAMPTZ,
  requested_by      BIGINT REFERENCES users (id),
  -- Señal de vida del bot: si es vieja, el panel muestra "bot sin señal".
  bot_heartbeat_at  TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status = 'QR_PENDING' OR qr IS NULL)
);

CREATE TRIGGER whatsapp_connection_state_set_updated_at
  BEFORE UPDATE ON whatsapp_connection_state
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO whatsapp_connection_state (id) VALUES (1);
REVOKE INSERT, DELETE ON whatsapp_connection_state FROM rotiseria_app_rw;

-- Una conversación por identificador de WhatsApp (JID). Si WhatsApp oculta el número (JID "@lid"),
-- phone_e164 queda NULL y NO se vincula a otro número: se muestra con su nombre de perfil o "Contacto #id".
CREATE TABLE conversations (
  id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wa_jid                 TEXT NOT NULL CHECK (wa_jid ~ '^[0-9]{5,20}@(s\.whatsapp\.net|lid)$'),
  phone_e164             TEXT CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  -- Nombre de perfil de WhatsApp (lo elige el contacto; puede cambiar).
  profile_name           TEXT CHECK (length(profile_name) <= 100),
  customer_id            BIGINT REFERENCES customers (id),
  order_id               BIGINT REFERENCES orders (id),
  -- AI/HUMAN. Por defecto HUMAN.
  mode                   TEXT NOT NULL DEFAULT 'HUMAN' CHECK (mode IN ('AI', 'HUMAN')),
  unread_count           INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  last_message_at        TIMESTAMPTZ,
  last_message_preview   TEXT CHECK (length(last_message_preview) <= 200),
  last_message_direction TEXT CHECK (last_message_direction IN ('IN', 'OUT')),
  version                INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX conversations_wa_jid_key ON conversations (wa_jid);
CREATE INDEX conversations_last_message_idx ON conversations (last_message_at DESC NULLS LAST, id DESC);
CREATE INDEX conversations_customer_idx ON conversations (customer_id);
CREATE INDEX conversations_phone_idx ON conversations (phone_e164);

CREATE TRIGGER conversations_set_updated_at
  BEFORE UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

REVOKE DELETE ON conversations FROM rotiseria_app_rw;

CREATE TABLE messages (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id    BIGINT NOT NULL REFERENCES conversations (id),
  -- ID del mensaje en WhatsApp. Único: un entrante repetido no se duplica. En salientes se genera
  -- ANTES de enviar, así el eco y los acuses del proveedor se reconocen.
  external_id        TEXT CHECK (length(external_id) BETWEEN 1 AND 128),
  direction          TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
  -- En v1 solo se procesa texto; el resto se registra con su tipo y un texto descriptivo.
  type               TEXT NOT NULL DEFAULT 'TEXT'
                     CHECK (type IN ('TEXT', 'IMAGE', 'AUDIO', 'VIDEO', 'DOCUMENT', 'STICKER', 'LOCATION', 'CONTACT', 'OTHER')),
  body               TEXT NOT NULL CHECK (length(body) <= 4096),
  -- Solo salientes: PENDING → SENT → DELIVERED → READ; FAILED; UNCERTAIN (posible envío sin confirmación).
  send_status        TEXT CHECK (send_status IN ('PENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNCERTAIN')),
  -- Origen del saliente: PANEL (persona), NOTIFICATION (aviso automático), PHONE (escrito desde el teléfono vinculado).
  source             TEXT NOT NULL CHECK (source IN ('CUSTOMER', 'PANEL', 'NOTIFICATION', 'PHONE', 'BOT')),
  author_user_id     BIGINT REFERENCES users (id),
  -- Idempotency-Key del panel: reintentar el mismo envío no crea dos mensajes.
  client_request_id  TEXT CHECK (length(client_request_id) BETWEEN 8 AND 100),
  error              TEXT CHECK (length(error) <= 500),
  wa_timestamp       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((direction = 'IN') = (send_status IS NULL)),
  CHECK ((direction = 'IN') = (source = 'CUSTOMER'))
);

CREATE UNIQUE INDEX messages_external_id_key ON messages (external_id);
CREATE UNIQUE INDEX messages_client_request_id_key ON messages (client_request_id);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at, id);

CREATE TRIGGER messages_set_updated_at
  BEFORE UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

REVOKE DELETE ON messages FROM rotiseria_app_rw;

-- Cola de envíos (fuente de verdad; Redis solo despierta al bot). Un registro por mensaje saliente.
-- PENDING → SENDING → SENT; FAILED = reintento programado (available_at); DEAD = sin más reintentos;
-- UNCERTAIN = se cortó durante el envío: NO se reenvía solo; SKIPPED = no se envía (lista de permitidos en
-- desarrollo o avisos apagados); CANCELLED = una persona lo descartó.
CREATE TABLE outbound_messages (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  idempotency_key       TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  message_id            BIGINT NOT NULL REFERENCES messages (id),
  conversation_id       BIGINT NOT NULL REFERENCES conversations (id),
  to_jid                TEXT NOT NULL CHECK (to_jid ~ '^[0-9]{5,20}@(s\.whatsapp\.net|lid)$'),
  body                  TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4096),
  kind                  TEXT NOT NULL CHECK (kind IN ('MANUAL', 'NOTIFICATION')),
  template_code         TEXT REFERENCES message_templates (code),
  order_id              BIGINT REFERENCES orders (id),
  status                TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'DEAD', 'UNCERTAIN', 'SKIPPED', 'CANCELLED')),
  attempts              INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts          INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  available_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- ID generado antes de enviar (igual a messages.external_id).
  provider_message_id   TEXT CHECK (length(provider_message_id) BETWEEN 1 AND 128),
  last_error            TEXT CHECK (length(last_error) <= 500),
  sending_started_at    TIMESTAMPTZ,
  sent_at               TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX outbound_messages_idempotency_key ON outbound_messages (idempotency_key);
CREATE UNIQUE INDEX outbound_messages_message_key ON outbound_messages (message_id);
CREATE INDEX outbound_messages_due_idx ON outbound_messages (available_at) WHERE status IN ('PENDING', 'FAILED');
CREATE INDEX outbound_messages_problem_idx ON outbound_messages (updated_at DESC) WHERE status IN ('DEAD', 'UNCERTAIN');

CREATE TRIGGER outbound_messages_set_updated_at
  BEFORE UPDATE ON outbound_messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

REVOKE DELETE ON outbound_messages FROM rotiseria_app_rw;
