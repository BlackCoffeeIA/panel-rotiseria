-- 0016_notifications_dismissals
-- Además de "Borrar notificaciones" (todas), poder borrar un aviso de a uno con la ✕.
-- Igual que el borrado total, es por usuario: los demás siguen viendo el aviso. Si el aviso se elimina por retención,
-- su borrado se va con él.

CREATE TABLE notification_dismissals (
  user_id          BIGINT NOT NULL REFERENCES users (id),
  notification_id  BIGINT NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
  dismissed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, notification_id)
);

CREATE INDEX notification_dismissals_notification_idx ON notification_dismissals (notification_id);
