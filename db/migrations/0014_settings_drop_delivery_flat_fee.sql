-- 0014_settings_drop_delivery_flat_fee
-- Con "Usar zonas de delivery" apagado el envío es sin cargo (solo se cobran los
-- productos). Se quita el costo de envío único agregado en 0013; nunca llegó a producción.

ALTER TABLE business_settings DROP COLUMN delivery_flat_fee_cents;
