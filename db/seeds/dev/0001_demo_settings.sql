-- DATOS DEMO — SOLO DESARROLLO. No son datos reales del negocio.
-- Re-ejecutable: reemplaza horarios y actualiza zonas demo.

UPDATE business_settings SET
  business_name         = '[DEMO] Rotisería Don Pepe',
  address               = '[DEMO] Dirección de ejemplo 123',
  phone                 = '',
  description           = '[DEMO] Pizzería y rotisería. Pizzas, empanadas, minutas y más.',
  min_order_cents       = 500000,
  prep_time_minutes     = 25,
  delivery_time_minutes = 40
WHERE id = 1;

DELETE FROM business_hours;
INSERT INTO business_hours (day_of_week, opens_at, closes_at) VALUES
  (1, '18:00', '00:00'),
  (2, '18:00', '00:00'),
  (3, '18:00', '00:00'),
  (4, '18:00', '00:00'),
  (5, '18:00', '01:00'),
  (6, '18:00', '01:00'),
  (0, '18:00', '00:00');

INSERT INTO delivery_zones (name, fee_cents, estimated_minutes, sort_order) VALUES
  ('[DEMO] Centro',        150000, 20, 1),
  ('[DEMO] Zona Norte',    200000, 30, 2),
  ('[DEMO] Zona Sur',      250000, 35, 3),
  ('[DEMO] Zonas alejadas', 350000, 45, 4)
ON CONFLICT ((lower(name))) DO UPDATE SET
  fee_cents         = EXCLUDED.fee_cents,
  estimated_minutes = EXCLUDED.estimated_minutes,
  sort_order        = EXCLUDED.sort_order;
