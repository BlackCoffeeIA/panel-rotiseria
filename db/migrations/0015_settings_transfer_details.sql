-- 0015_settings_transfer_details
-- Medios de pago:
-- 1) Por ahora el local cobra solo en efectivo o por transferencia (bancaria o Mercado Pago, que también es una
--    transferencia). Se apagan Mercado Pago y Tarjeta; quedan en el catálogo porque los pedidos viejos los referencian.
-- 2) Datos de la cuenta para transferir (alias, CBU/CVU, titular, banco o billetera y una nota). Los manda el bot, con
--    texto armado por el sistema, cuando un pedido por WhatsApp se confirma con transferencia.
-- 3) Nuevo aviso de la campanita: pedido por WhatsApp a pagar con transferencia (hay que verificar que llegue).

ALTER TABLE business_settings
  ADD COLUMN transfer_alias   TEXT NOT NULL DEFAULT '' CHECK (transfer_alias = '' OR transfer_alias ~ '^[A-Za-z0-9.-]{6,20}$'),
  ADD COLUMN transfer_cbu     TEXT NOT NULL DEFAULT '' CHECK (transfer_cbu = '' OR transfer_cbu ~ '^[0-9]{22}$'),
  ADD COLUMN transfer_holder  TEXT NOT NULL DEFAULT '' CHECK (length(transfer_holder) <= 80),
  ADD COLUMN transfer_bank    TEXT NOT NULL DEFAULT '' CHECK (length(transfer_bank) <= 60),
  ADD COLUMN transfer_note    TEXT NOT NULL DEFAULT '' CHECK (length(transfer_note) <= 200);

-- Siempre queda al menos un medio habilitado: si solo estaba Mercado Pago o Tarjeta, pasa a Efectivo.
UPDATE payment_methods SET is_enabled = true
 WHERE code = 'CASH'
   AND NOT EXISTS (SELECT 1 FROM payment_methods WHERE code IN ('CASH', 'TRANSFER') AND is_enabled);
UPDATE payment_methods SET is_enabled = false WHERE code IN ('MERCADO_PAGO', 'CARD');
UPDATE payment_methods SET name = 'Transferencia' WHERE code = 'TRANSFER';

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('NEEDS_HUMAN', 'NEW_ORDER', 'SEND_PROBLEM', 'AI_BUDGET', 'TRANSFER_PENDING'));
