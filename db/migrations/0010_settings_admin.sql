-- 0010_settings_admin
-- Configuración editable desde el panel: control de versión para que dos personas editando a la vez no se
-- pisen (conflicto = 409), y los avisos automáticos de pedidos pasan a elegirse desde Configuración.

-- Datos del negocio y reglas de pedidos (misma fila) y horarios (se guardan como un bloque semanal).
ALTER TABLE business_settings
  ADD COLUMN version       INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  ADD COLUMN hours_version INTEGER NOT NULL DEFAULT 1 CHECK (hours_version >= 1);

ALTER TABLE delivery_zones
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

ALTER TABLE message_templates
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

ALTER TABLE users
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

-- Las zonas se desactivan, no se borran (los pedidos guardan la zona usada).
REVOKE DELETE ON delivery_zones FROM rotiseria_app_rw;

-- Avisos de pedidos: hasta ahora se elegían con WHATSAPP_NOTIFY_ON (por defecto solo "salió a reparto", decisión del
-- usuario del 2026-10-12). Desde esta versión manda `is_enabled` de cada plantilla; se conserva esa elección.
-- WHATSAPP_NOTIFICATIONS_ENABLED sigue siendo el interruptor general del servidor.
UPDATE message_templates SET is_enabled = (code = 'ORDER_OUT_FOR_DELIVERY')
 WHERE code IN ('ORDER_CONFIRMED', 'ORDER_PREPARING', 'ORDER_READY_PICKUP', 'ORDER_OUT_FOR_DELIVERY');
