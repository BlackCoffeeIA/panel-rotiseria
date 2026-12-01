-- 0013_settings_delivery_mode_users_delete
-- Ajustes de configuración y usuarios:
-- 1) Interruptor general de zonas de delivery. Apagado: los pedidos con delivery no piden zona y se cobra un costo de
--    envío único. Encendido (por defecto, como hasta ahora): el costo sale de la zona elegida.
-- 2) Borrar usuarios. Es una baja lógica: el usuario desaparece del panel y no puede entrar más, pero la fila queda para
--    que la auditoría y el historial sigan mostrando quién hizo cada cosa. Su nombre de usuario queda libre.
--    La app sigue sin poder hacer DELETE sobre users.

ALTER TABLE business_settings
  ADD COLUMN delivery_zones_enabled   BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN delivery_flat_fee_cents  BIGINT NOT NULL DEFAULT 0 CHECK (delivery_flat_fee_cents >= 0);

ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;
-- Un usuario borrado queda inactivo para siempre.
ALTER TABLE users ADD CONSTRAINT users_deleted_inactive CHECK (deleted_at IS NULL OR NOT is_active);

DROP INDEX users_username_key;
CREATE UNIQUE INDEX users_username_key ON users (username) WHERE deleted_at IS NULL;

-- Con las zonas apagadas un pedido con delivery no lleva zona: sigue exigiendo dirección.
ALTER TABLE orders DROP CONSTRAINT orders_check1;
ALTER TABLE orders ADD CONSTRAINT orders_delivery_data_check CHECK (
  (delivery_type = 'DELIVERY' AND delivery_address IS NOT NULL)
  OR (delivery_type = 'PICKUP' AND delivery_address IS NULL AND delivery_zone_id IS NULL AND delivery_fee_cents = 0)
);
