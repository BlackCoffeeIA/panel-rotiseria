-- DATOS DEMO — SOLO DESARROLLO. Productos, precios y clientes de ejemplo, no reales.
-- Todos los nombres llevan el prefijo [DEMO]. Teléfonos ficticios (11 0000-00xx). Re-ejecutable.

DO $$
DECLARE
  p_id BIGINT;
  item RECORD;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('pizzas',    '[DEMO] Pizza Muzzarella', 'Clásica pizza de muzzarella con salsa de tomate casera y orégano.', 'Muzzarella, salsa de tomate, orégano, aceitunas', 850000, true,  true),
      ('pizzas',    '[DEMO] Pizza Napolitana', 'Muzzarella, rodajas de tomate, ajo y perejil.',                       'Muzzarella, tomate, ajo, perejil',                900000, true,  false),
      ('pizzas',    '[DEMO] Pizza Especial',   'Muzzarella, jamón, morrones y huevo.',                                'Muzzarella, jamón, morrón, huevo',                1000000, true, false),
      ('empanadas', '[DEMO] Empanada de carne','Carne cortada a cuchillo, al horno.',                                 '',                                                130000, true,  false),
      ('empanadas', '[DEMO] Empanada de jamón y queso', 'Jamón cocido y muzzarella.',                                 '',                                                130000, true,  false),
      ('minutas',   '[DEMO] Milanesa con papas','Milanesa de ternera con papas fritas.',                              '',                                                850000, true,  false),
      ('minutas',   '[DEMO] Fainá',            'Porción de fainá.',                                                   '',                                                100000, true,  false),
      ('bebidas',   '[DEMO] Coca Cola 1.5L',   'Gaseosa 1,5 litros.',                                                 '',                                                300000, false, false),
      ('pizzas',    '[DEMO] Pizza Fugazzeta',  'Muzzarella y cebolla, sin salsa.',                                    'Muzzarella, cebolla, orégano',                    950000, true,  true),
      ('pizzas',    '[DEMO] Pizza Calabresa',  'Muzzarella y longaniza calabresa.',                                   'Muzzarella, longaniza, salsa de tomate',          1050000, true, false),
      ('pizzas',    '[DEMO] Pizza Cuatro Quesos','Muzzarella, roquefort, provolone y parmesano.',                     'Cuatro quesos',                                   1150000, true, false),
      ('empanadas', '[DEMO] Empanada de pollo','Pollo, cebolla y morrón.',                                            '',                                                130000, true,  false),
      ('empanadas', '[DEMO] Empanada de humita','Choclo cremoso con salsa blanca.',                                   '',                                                130000, true,  false),
      ('minutas',   '[DEMO] Pollo al spiedo',  'Pollo entero al spiedo con papas.',                                   '',                                                1200000, true, true),
      ('minutas',   '[DEMO] Milanesa napolitana con papas','Milanesa con jamón, salsa y muzzarella.',                 '',                                                1050000, true, false),
      ('minutas',   '[DEMO] Tarta de verdura', 'Tarta de acelga y huevo, entera.',                                    '',                                                700000, true,  false),
      ('bebidas',   '[DEMO] Agua mineral 1.5L','Agua sin gas.',                                                       '',                                                180000, true,  false),
      ('bebidas',   '[DEMO] Cerveza 1L',       'Cerveza rubia, botella de litro.',                                    '',                                                350000, true,  false)
    ) AS t(slug, name, description, ingredients, price, available, featured)
  LOOP
    SELECT p.id INTO p_id FROM products p JOIN categories c ON c.id = p.category_id
     WHERE c.slug = item.slug AND c.archived_at IS NULL AND lower(p.name) = lower(item.name) AND p.archived_at IS NULL;
    IF p_id IS NULL THEN
      INSERT INTO products (category_id, name, description, ingredients, base_price_cents, is_available, is_featured)
      SELECT c.id, item.name, item.description, item.ingredients, item.price, item.available, item.featured
        FROM categories c WHERE c.slug = item.slug AND c.archived_at IS NULL
      RETURNING id INTO p_id;
      INSERT INTO price_history (product_id, entity_type, entity_id, label, old_price_cents, new_price_cents)
      VALUES (p_id, 'PRODUCT', p_id, item.name, NULL, item.price);
    END IF;
  END LOOP;

  -- Tamaños y extras de la muzzarella.
  SELECT id INTO p_id FROM products WHERE name = '[DEMO] Pizza Muzzarella' AND archived_at IS NULL;
  INSERT INTO product_variants (product_id, name, price_cents, sort_order)
  SELECT p_id, v.name, v.price, v.ord FROM (VALUES ('Porción', 150000, 0), ('Mediana (8 porciones)', 850000, 1), ('Grande (12 porciones)', 1100000, 2)) AS v(name, price, ord)
  ON CONFLICT DO NOTHING;
  INSERT INTO product_extras (product_id, name, price_cents, sort_order)
  SELECT p_id, e.name, e.price, e.ord FROM (VALUES ('Aceitunas', 50000, 0), ('Rúcula', 70000, 1), ('Jamón', 80000, 2), ('Ananá', 80000, 3)) AS e(name, price, ord)
  ON CONFLICT DO NOTHING;

  -- Tamaños de las otras pizzas (precio de la grande ≈ 1,3 × mediana).
  FOR item IN SELECT id, base_price_cents FROM products
               WHERE name IN ('[DEMO] Pizza Fugazzeta', '[DEMO] Pizza Calabresa', '[DEMO] Pizza Cuatro Quesos') AND archived_at IS NULL LOOP
    INSERT INTO product_variants (product_id, name, price_cents, sort_order)
    VALUES (item.id, 'Mediana (8 porciones)', item.base_price_cents, 0),
           (item.id, 'Grande (12 porciones)', round(item.base_price_cents * 1.3 / 10000) * 10000, 1)
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- Pollo entero o medio.
  SELECT id INTO p_id FROM products WHERE name = '[DEMO] Pollo al spiedo' AND archived_at IS NULL;
  INSERT INTO product_variants (product_id, name, price_cents, sort_order)
  VALUES (p_id, 'Entero', 1200000, 0), (p_id, 'Medio', 650000, 1)
  ON CONFLICT DO NOTHING;

  -- Empanadas por unidad y por docena.
  FOR item IN SELECT id FROM products WHERE name LIKE '[DEMO] Empanada%' AND archived_at IS NULL LOOP
    INSERT INTO product_variants (product_id, name, price_cents, sort_order)
    VALUES (item.id, 'Unidad', 130000, 0), (item.id, 'Docena', 1400000, 1)
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- Combo de ejemplo: 1 muzzarella grande + 1 Coca Cola.
  SELECT id INTO p_id FROM products WHERE name = '[DEMO] Promo Familiar' AND archived_at IS NULL;
  IF p_id IS NULL THEN
    INSERT INTO products (category_id, product_type, name, description, base_price_cents)
    SELECT id, 'COMBO', '[DEMO] Promo Familiar', 'Pizza muzzarella grande + Coca Cola 1.5L.', 1300000 FROM categories WHERE slug = 'promos' AND archived_at IS NULL
    RETURNING id INTO p_id;
    INSERT INTO product_combo_items (combo_product_id, item_product_id, item_variant_id, quantity, sort_order)
    SELECT p_id, m.id, v.id, 1, 0
      FROM products m JOIN product_variants v ON v.product_id = m.id AND v.name = 'Grande (12 porciones)'
     WHERE m.name = '[DEMO] Pizza Muzzarella' AND m.archived_at IS NULL;
    INSERT INTO product_combo_items (combo_product_id, item_product_id, quantity, sort_order)
    SELECT p_id, id, 1, 1 FROM products WHERE name = '[DEMO] Coca Cola 1.5L' AND archived_at IS NULL;
    INSERT INTO price_history (product_id, entity_type, entity_id, label, old_price_cents, new_price_cents)
    VALUES (p_id, 'PRODUCT', p_id, '[DEMO] Promo Familiar', NULL, 1300000);
  END IF;
END $$;

-- Clientes ficticios.
INSERT INTO customers (full_name, phone_e164, email) VALUES
  ('[DEMO] María López',     '+5491100000001', 'maria.demo@example.com'),
  ('[DEMO] Juan Pérez',      '+5491100000002', NULL),
  ('[DEMO] Sofía Martínez',  '+5491100000003', NULL),
  ('[DEMO] Diego Rojas',     '+5491100000004', NULL),
  ('[DEMO] Carla Gómez',     '+5491100000005', NULL),
  ('[DEMO] Lucía Fernández', '+5491100000006', NULL),
  ('[DEMO] Martín Díaz',     '+5491100000007', NULL),
  ('[DEMO] Valentina Ruiz',  '+5491100000008', NULL),
  ('[DEMO] Federico Álvarez','+5491100000009', NULL),
  ('[DEMO] Camila Torres',   '+5491100000010', NULL),
  ('[DEMO] Nicolás Romero',  '+5491100000011', NULL),
  ('[DEMO] Florencia Sosa',  '+5491100000012', NULL),
  ('[DEMO] Agustín Benítez', '+5491100000013', NULL),
  ('[DEMO] Julieta Medina',  '+5491100000014', NULL),
  ('[DEMO] Tomás Herrera',   '+5491100000015', NULL)
ON CONFLICT (phone_e164) DO NOTHING;

-- Una dirección ficticia por cliente demo (calle inventada + número), en zonas repartidas.
INSERT INTO customer_addresses (customer_id, label, street, details, delivery_instructions, zone_id, is_default)
SELECT c.id, 'Casa',
       '[DEMO] Calle Falsa ' || (100 + (right(c.phone_e164, 2)::int * 37) % 900),
       CASE WHEN right(c.phone_e164, 1)::int % 3 = 0 THEN 'Depto ' || right(c.phone_e164, 1) || 'B' ELSE '' END,
       CASE WHEN c.phone_e164 = '+5491100000001' THEN 'Timbre al lado del portón' ELSE '' END,
       (SELECT id FROM delivery_zones WHERE name LIKE '[DEMO]%' ORDER BY sort_order
         OFFSET (right(c.phone_e164, 2)::int % 3) LIMIT 1),
       true
  FROM customers c
 WHERE c.full_name LIKE '[DEMO]%'
   AND NOT EXISTS (SELECT 1 FROM customer_addresses a WHERE a.customer_id = c.id);
