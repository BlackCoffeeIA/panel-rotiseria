-- 0009_ai
-- Bot inteligente: interruptor y límite de gasto, registro de cada respuesta de la IA, cotizaciones que el
-- cliente debe confirmar, derivación a humano ("necesita atención") y respuestas de la IA en la cola de envíos.
-- La IA nunca escribe pedidos ni precios por su cuenta: cotiza y crea pedidos a través del panel.

-- Fila única. El bot solo responde si AI_ENABLED=true en su entorno Y enabled=true acá (lo cambia un ADMIN).
CREATE TABLE ai_settings (
  id                   SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled              BOOLEAN NOT NULL DEFAULT false,
  -- Gasto máximo estimado por día (hora argentina), en millonésimas de dólar (1 USD = 1.000.000).
  daily_budget_micros  BIGINT NOT NULL DEFAULT 1000000 CHECK (daily_budget_micros BETWEEN 0 AND 100000000),
  updated_by           BIGINT REFERENCES users (id),
  -- Lo informa el bot al arrancar: modelo configurado y si la IA puede funcionar (clave, precios).
  bot_model            TEXT CHECK (length(bot_model) <= 100),
  bot_ai_ready         BOOLEAN NOT NULL DEFAULT false,
  bot_ai_issue         TEXT CHECK (length(bot_ai_issue) <= 300),
  bot_reported_at      TIMESTAMPTZ,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER ai_settings_set_updated_at
  BEFORE UPDATE ON ai_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO ai_settings (id) VALUES (1);
REVOKE INSERT, DELETE ON ai_settings FROM rotiseria_app_rw;

-- Derivación a humano: la conversación queda marcada hasta que una persona la atiende.
ALTER TABLE conversations
  ADD COLUMN needs_human        BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN needs_human_reason TEXT CHECK (length(needs_human_reason) <= 200),
  ADD COLUMN needs_human_at     TIMESTAMPTZ,
  -- Último mensaje que la IA ya consideró: al reiniciar el bot o al activar el modo IA no se responden mensajes viejos.
  ADD COLUMN ai_last_message_id BIGINT;

CREATE INDEX conversations_needs_human_idx ON conversations (needs_human_at DESC) WHERE needs_human;

-- Respuestas de la IA en la cola de envíos (mismas reglas: de a una, "escribiendo…", lista de permitidos).
ALTER TABLE outbound_messages DROP CONSTRAINT outbound_messages_kind_check;
ALTER TABLE outbound_messages ADD CONSTRAINT outbound_messages_kind_check CHECK (kind IN ('MANUAL', 'NOTIFICATION', 'AI'));

-- Una fila por ejecución de la IA (respuesta, derivación, error) o transcripción de audio. Base del límite de gasto.
CREATE TABLE ai_runs (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id     BIGINT NOT NULL REFERENCES conversations (id),
  kind                TEXT NOT NULL CHECK (kind IN ('REPLY', 'TRANSCRIPTION')),
  -- Último mensaje entrante considerado.
  trigger_message_id  BIGINT REFERENCES messages (id),
  model               TEXT NOT NULL CHECK (length(model) BETWEEN 1 AND 100),
  outcome             TEXT NOT NULL CHECK (outcome IN ('REPLIED', 'HANDOFF', 'BLOCKED', 'ERROR', 'TRANSCRIBED')),
  input_tokens        INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens       INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  audio_seconds       INTEGER NOT NULL DEFAULT 0 CHECK (audio_seconds >= 0),
  cost_micros         BIGINT NOT NULL DEFAULT 0 CHECK (cost_micros >= 0),
  tool_calls          INTEGER NOT NULL DEFAULT 0 CHECK (tool_calls >= 0),
  duration_ms         INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  -- Motivo de la derivación o del error (sin datos personales).
  detail              TEXT CHECK (length(detail) <= 300),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ai_runs_created_idx ON ai_runs (created_at);
CREATE INDEX ai_runs_conversation_idx ON ai_runs (conversation_id, created_at);
REVOKE UPDATE, DELETE ON ai_runs FROM rotiseria_app_rw;

-- Cotización que la IA le muestra al cliente. Solo se convierte en pedido si sigue abierta, no venció, se le mostró
-- el resumen al cliente y el cliente respondió después. El total lo vuelve a calcular el panel al crear el pedido.
CREATE TABLE ai_quotes (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id   BIGINT NOT NULL REFERENCES conversations (id),
  -- Datos del pedido tal como se enviarán al panel (ids y cantidades; nunca precios).
  order_input       JSONB NOT NULL CHECK (jsonb_typeof(order_input) = 'object'),
  total_cents       BIGINT NOT NULL CHECK (total_cents >= 0),
  -- Resumen que se le mostró al cliente (para verificar que efectivamente lo vio).
  summary           TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 2000),
  status            TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ORDERED', 'SUPERSEDED', 'EXPIRED')),
  order_id          BIGINT REFERENCES orders (id),
  expires_at        TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'ORDERED') = (order_id IS NOT NULL))
);

CREATE INDEX ai_quotes_conversation_idx ON ai_quotes (conversation_id, created_at DESC);

CREATE TRIGGER ai_quotes_set_updated_at
  BEFORE UPDATE ON ai_quotes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

REVOKE DELETE ON ai_quotes FROM rotiseria_app_rw;
