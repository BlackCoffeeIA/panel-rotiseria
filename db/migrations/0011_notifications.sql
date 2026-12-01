-- 0011_notifications
-- Campanita: las notificaciones no se van solas al resolverse; cada persona las borra
-- con "Borrar notificaciones". El panel registra cada aviso la primera vez que lo detecta (clave única: no se duplica)
-- y guarda hasta cuándo borró cada usuario.

CREATE TABLE notifications (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Identifica el hecho (p. ej. "order-15", "chat-3-<hora>"): el mismo hecho nunca genera dos avisos.
  key          TEXT NOT NULL UNIQUE CHECK (length(key) BETWEEN 1 AND 200),
  kind         TEXT NOT NULL CHECK (kind IN ('NEEDS_HUMAN', 'NEW_ORDER', 'SEND_PROBLEM', 'AI_BUDGET')),
  tone         TEXT NOT NULL CHECK (tone IN ('danger', 'warning')),
  title        TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  detail       TEXT NOT NULL CHECK (length(detail) <= 400),
  href         TEXT NOT NULL CHECK (href LIKE '/%' AND length(href) <= 200),
  -- Momento del hecho y momento en que el panel lo registró (el borrado compara contra este último).
  occurred_at  TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX notifications_created_idx ON notifications (created_at DESC);

-- Hasta cuándo borró cada usuario (las anteriores no se le muestran; a los demás usuarios sí).
CREATE TABLE notification_clears (
  user_id     BIGINT PRIMARY KEY REFERENCES users (id),
  cleared_at  TIMESTAMPTZ NOT NULL
);
