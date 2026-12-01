-- DATOS DEMO — SOLO DESARROLLO. Pedidos y chats ficticios para que Reportes, Historial, Cocina y Chats no estén vacíos.
-- Clientes y productos [DEMO] de 0002. Se cargan una sola vez: si ya hay pedidos demo, no hace nada.
-- No genera eventos de outbox: no se manda ningún WhatsApp. Pagos registrados a nombre del primer usuario
-- (si todavía no hay usuarios, los pedidos quedan sin cobrar).
--
-- Últimos 60 días (Reportes compara con el período anterior): entre 6 y 15 pedidos por noche (más viernes y sábados), de 19 a 23:30 h, casi todos entregados
-- o retirados y algunos cancelados. Hoy: pedidos en curso en cada columna de Cocina.

DO $$
DECLARE
  tz CONSTANT TEXT := 'America/Argentina/Buenos_Aires';
  admin_id BIGINT;
  customer_ids BIGINT[];
  product_ids BIGINT[];
  zone_id BIGINT;
  zone_name TEXT;
  cust RECORD;
  prod RECORD;
  variant RECORD;
  addr RECORD;
  day_offset INT;
  per_day INT;
  i INT;
  n_items INT;
  k INT;
  qty INT;
  v_order BIGINT;
  created TIMESTAMPTZ;
  t TIMESTAMPTZ;
  delivery BOOLEAN;
  final_status TEXT;
  subtotal BIGINT;
  fee BIGINT;
  unit BIGINT;
  method TEXT;
  item_type TEXT;
  combo JSONB;
  pick BIGINT;
  pace NUMERIC;
  -- Pedidos en curso de hoy: estado final y minutos desde que entraron.
  -- En orden de llegada, para que los números de pedido crezcan con la hora.
  live CONSTANT TEXT[] := ARRAY['OUT_FOR_DELIVERY','READY','PREPARING','PREPARING','CONFIRMED','CONFIRMED','NEW','NEW'];
  live_minutes CONSTANT INT[] := ARRAY[38, 31, 24, 18, 12, 9, 6, 2];
  day_minutes INT[];
  steps TEXT[];
  step TEXT;
  prev TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE customer_name LIKE '[DEMO]%') THEN
    RAISE NOTICE 'Ya hay pedidos demo: no se cargan de nuevo.';
    RETURN;
  END IF;

  PERFORM setseed(0.42);  -- siempre los mismos datos
  SELECT id INTO admin_id FROM users WHERE deleted_at IS NULL AND role = 'ADMIN' ORDER BY id LIMIT 1;
  SELECT array_agg(id ORDER BY id) INTO customer_ids FROM customers WHERE full_name LIKE '[DEMO]%';
  SELECT array_agg(id ORDER BY id) INTO product_ids FROM products
   WHERE name LIKE '[DEMO]%' AND archived_at IS NULL AND is_available;
  IF customer_ids IS NULL OR product_ids IS NULL THEN
    RAISE NOTICE 'Faltan clientes o productos demo (0002): no se cargan pedidos.';
    RETURN;
  END IF;

  -- day_offset 60..1 = noches anteriores; 0 = hoy (pedidos en curso).
  FOR day_offset IN REVERSE 60..0 LOOP
    IF day_offset = 0 THEN
      per_day := array_length(live, 1);
    ELSE
      per_day := 6 + floor(random() * 6)::int
        + CASE WHEN extract(isodow FROM (now() AT TIME ZONE tz)::date - day_offset) IN (5, 6) THEN 4 ELSE 0 END;
    END IF;

    -- Horarios de la noche ya ordenados: el número de pedido sigue el orden de llegada.
    SELECT array_agg(m ORDER BY m) INTO day_minutes
      FROM (SELECT floor(random() * 270)::int AS m FROM generate_series(1, per_day)) x;

    FOR i IN 1..per_day LOOP
      IF day_offset = 0 THEN
        created := now() - make_interval(mins => live_minutes[i]);
        final_status := live[i];
        delivery := final_status = 'OUT_FOR_DELIVERY' OR random() < 0.6;
      ELSE
        created := (((now() AT TIME ZONE tz)::date - day_offset) + time '19:00'
                    + make_interval(mins => day_minutes[i])) AT TIME ZONE tz;
        delivery := random() < 0.6;
        final_status := CASE WHEN random() < 0.07 THEN 'CANCELLED' WHEN delivery THEN 'DELIVERED' ELSE 'PICKED_UP' END;
      END IF;

      -- El azar se calcula antes: dentro del WHERE, random() cambia en cada fila revisada.
      pick := customer_ids[1 + floor(random() * array_length(customer_ids, 1))::int];
      SELECT * INTO cust FROM customers WHERE id = pick;
      SELECT * INTO addr FROM customer_addresses WHERE customer_id = cust.id ORDER BY is_default DESC, id LIMIT 1;
      IF delivery AND addr IS NULL THEN delivery := false; END IF;
      IF NOT delivery AND final_status IN ('OUT_FOR_DELIVERY', 'DELIVERED') THEN
        final_status := CASE WHEN final_status = 'DELIVERED' THEN 'PICKED_UP' ELSE 'READY' END;
      END IF;
      zone_id := NULL; zone_name := NULL; fee := 0;
      IF delivery THEN
        SELECT z.id, z.name, z.fee_cents INTO zone_id, zone_name, fee FROM delivery_zones z WHERE z.id = addr.zone_id;
        fee := coalesce(fee, 0);
      END IF;
      method := CASE WHEN random() < 0.6 THEN 'CASH' ELSE 'TRANSFER' END;

      INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, status, payment_method_code,
                          delivery_address, delivery_details, delivery_instructions, delivery_zone_id, delivery_zone_name,
                          subtotal_cents, delivery_fee_cents, total_cents, source, created_by, created_at, updated_at,
                          status_changed_at)
      VALUES (cust.id, cust.full_name, cust.phone_e164, CASE WHEN delivery THEN 'DELIVERY' ELSE 'PICKUP' END, 'NEW', method,
              CASE WHEN delivery THEN addr.street END, CASE WHEN delivery THEN addr.details ELSE '' END,
              CASE WHEN delivery THEN addr.delivery_instructions ELSE '' END,
              zone_id, zone_name,
              0, 0, 0, CASE WHEN random() < 0.35 THEN 'WHATSAPP' ELSE 'PANEL' END,
              admin_id, created, created, created)
      RETURNING id INTO v_order;

      -- Ítems: 1 a 3 productos distintos, precio de una variante si tiene.
      subtotal := 0;
      n_items := 1 + floor(random() * 3)::int;
      FOR k IN 1..n_items LOOP
        pick := product_ids[1 + floor(random() * array_length(product_ids, 1))::int];
        SELECT * INTO prod FROM products WHERE id = pick;
        CONTINUE WHEN EXISTS (SELECT 1 FROM order_items WHERE order_items.order_id = v_order AND order_items.product_id = prod.id);
        SELECT * INTO variant FROM product_variants WHERE product_id = prod.id ORDER BY random() LIMIT 1;
        unit := coalesce(variant.price_cents, prod.base_price_cents);
        qty := CASE WHEN variant.name = 'Unidad' THEN 3 + floor(random() * 6)::int
                    WHEN prod.name LIKE '%Empanada%' OR random() < 0.8 THEN 1 ELSE 2 END;
        item_type := prod.product_type;
        combo := NULL;
        IF item_type = 'COMBO' THEN
          SELECT coalesce(jsonb_agg(jsonb_build_object('name', ip.name, 'variantName', iv.name, 'quantity', ci.quantity)
                                    ORDER BY ci.sort_order, ci.id), '[]'::jsonb)
            INTO combo
            FROM product_combo_items ci JOIN products ip ON ip.id = ci.item_product_id
            LEFT JOIN product_variants iv ON iv.id = ci.item_variant_id
           WHERE ci.combo_product_id = prod.id;
        END IF;
        INSERT INTO order_items (order_id, product_id, variant_id, product_type, product_name, variant_name, quantity,
                                 unit_price_cents, extras_unit_cents, line_total_cents, combo_components, sort_order)
        VALUES (v_order, prod.id, variant.id, item_type, prod.name, variant.name, qty, unit, 0, unit * qty, combo, k);
        subtotal := subtotal + unit * qty;
      END LOOP;

      UPDATE orders SET subtotal_cents = subtotal, total_cents = subtotal + fee, delivery_fee_cents = fee
       WHERE id = v_order;

      -- Recorrido de estados con tiempos realistas, y su historial.
      steps := CASE final_status
        WHEN 'NEW'              THEN ARRAY['NEW']
        WHEN 'CONFIRMED'        THEN ARRAY['NEW','CONFIRMED']
        WHEN 'PREPARING'        THEN ARRAY['NEW','CONFIRMED','PREPARING']
        WHEN 'READY'            THEN ARRAY['NEW','CONFIRMED','PREPARING','READY']
        WHEN 'OUT_FOR_DELIVERY' THEN ARRAY['NEW','CONFIRMED','PREPARING','READY','OUT_FOR_DELIVERY']
        WHEN 'DELIVERED'        THEN ARRAY['NEW','CONFIRMED','PREPARING','READY','OUT_FOR_DELIVERY','DELIVERED']
        WHEN 'PICKED_UP'        THEN ARRAY['NEW','CONFIRMED','PREPARING','READY','PICKED_UP']
        WHEN 'CANCELLED'        THEN ARRAY['NEW','CANCELLED']
      END;
      t := created;
      prev := NULL;
      -- Hoy los pasos van más rápido para que cada pedido en curso quede en su columna con tiempos creíbles.
      pace := CASE WHEN day_offset = 0 THEN 0.5 ELSE 1 END;
      FOREACH step IN ARRAY steps LOOP
        IF prev IS NOT NULL THEN
          t := t + pace * CASE step
            WHEN 'CONFIRMED' THEN make_interval(mins => 1 + floor(random() * 3)::int)
            WHEN 'PREPARING' THEN make_interval(mins => 2 + floor(random() * 4)::int)
            WHEN 'READY'     THEN make_interval(mins => 14 + floor(random() * 16)::int)
            WHEN 'OUT_FOR_DELIVERY' THEN make_interval(mins => 2 + floor(random() * 6)::int)
            WHEN 'DELIVERED' THEN make_interval(mins => 12 + floor(random() * 18)::int)
            WHEN 'PICKED_UP' THEN make_interval(mins => 3 + floor(random() * 12)::int)
            ELSE make_interval(mins => 4)
          END;
          -- Los pedidos de hoy no pueden tener pasos en el futuro.
          IF t > now() THEN t := now() - make_interval(secs => 30); END IF;
        END IF;
        INSERT INTO order_status_history (order_id, from_status, to_status, actor_user_id, origin, reason, created_at)
        VALUES (v_order, prev, step, admin_id,
                CASE WHEN step IN ('PREPARING', 'READY') THEN 'KITCHEN' ELSE 'PANEL' END,
                CASE WHEN step = 'CANCELLED' THEN 'El cliente canceló (demo)' END, t);
        prev := step;
      END LOOP;

      UPDATE orders SET
        status = final_status,
        status_changed_at = t,
        updated_at = t,
        cancel_reason = CASE WHEN final_status = 'CANCELLED' THEN 'El cliente canceló (demo)' END,
        confirmed_at = (SELECT min(created_at) FROM order_status_history h WHERE h.order_id = orders.id AND to_status = 'CONFIRMED'),
        preparing_at = (SELECT min(created_at) FROM order_status_history h WHERE h.order_id = orders.id AND to_status = 'PREPARING'),
        ready_at = (SELECT min(created_at) FROM order_status_history h WHERE h.order_id = orders.id AND to_status = 'READY'),
        out_for_delivery_at = (SELECT min(created_at) FROM order_status_history h WHERE h.order_id = orders.id AND to_status = 'OUT_FOR_DELIVERY'),
        delivered_at = (SELECT min(created_at) FROM order_status_history h WHERE h.order_id = orders.id AND to_status = 'DELIVERED'),
        picked_up_at = (SELECT min(created_at) FROM order_status_history h WHERE h.order_id = orders.id AND to_status = 'PICKED_UP'),
        cancelled_at = (SELECT min(created_at) FROM order_status_history h WHERE h.order_id = orders.id AND to_status = 'CANCELLED')
      WHERE id = v_order;

      -- Cobro: entregados/retirados (y algunos en curso por transferencia) quedan pagados, con su registro.
      IF admin_id IS NOT NULL AND (final_status IN ('DELIVERED', 'PICKED_UP') OR (day_offset = 0 AND method = 'TRANSFER'
          AND final_status <> 'NEW')) THEN
        INSERT INTO order_payments (order_id, amount_cents, payment_method_code, reference, recorded_by, created_at)
        SELECT id, total_cents, method, CASE WHEN method = 'TRANSFER' THEN 'Demo' ELSE '' END, admin_id, t
          FROM orders WHERE id = v_order;
        UPDATE orders SET payment_status = 'PAID', paid_cents = total_cents WHERE id = v_order;
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Chats ficticios (teléfonos 11 0000-00xx, que no existen). Uno atendido por la IA, uno que pide una persona y una
-- consulta ya respondida. Sin outbox: no sale ningún mensaje.
DO $$
DECLARE
  conv_id BIGINT;
  c RECORD;
  m RECORD;
  base TIMESTAMPTZ;
BEGIN
  IF EXISTS (SELECT 1 FROM conversations WHERE profile_name LIKE '[DEMO]%') THEN RETURN; END IF;

  FOR c IN SELECT * FROM (VALUES
      ('+5491100000001', '[DEMO] María López',    'AI',    false, NULL::TEXT, 35),
      ('+5491100000004', '[DEMO] Diego Rojas',    'HUMAN', true,  'El cliente pidió hablar con una persona.', 12),
      ('+5491100000007', '[DEMO] Martín Díaz',    'HUMAN', false, NULL, 90)
    ) AS t(phone, name, mode, needs_human, reason, minutes_ago)
  LOOP
    base := now() - make_interval(mins => c.minutes_ago);
    INSERT INTO conversations (wa_jid, phone_e164, profile_name, customer_id, mode, needs_human, needs_human_reason,
                               needs_human_at, created_at)
    VALUES (substr(c.phone, 2) || '@s.whatsapp.net', c.phone, c.name,
            (SELECT id FROM customers WHERE phone_e164 = c.phone), c.mode, c.needs_human, c.reason,
            CASE WHEN c.needs_human THEN base + interval '2 minutes' END, base)
    RETURNING id INTO conv_id;

    FOR m IN SELECT * FROM (VALUES
        -- María: pedido con la IA.
        ('+5491100000001', 0, 'IN',  'CUSTOMER', 'Hola! Quería una pizza muzzarella grande y media docena de empanadas de carne'),
        ('+5491100000001', 1, 'OUT', 'BOT',      '¡Hola María! Te paso el resumen: 1 Pizza Muzzarella grande ($ 11.000) y 6 empanadas de carne ($ 7.800). Total: $ 18.800. ¿Es para retirar o con envío?'),
        ('+5491100000001', 2, 'IN',  'CUSTOMER', 'Con envío a casa porfa'),
        ('+5491100000001', 3, 'OUT', 'BOT',      'Perfecto, a Calle Falsa 137 (Zona Norte) el envío es $ 2.000. Total $ 20.800. ¿Confirmo el pedido?'),
        ('+5491100000001', 4, 'IN',  'CUSTOMER', 'Si, confirmo. Pago en efectivo'),
        ('+5491100000001', 5, 'OUT', 'BOT',      '¡Listo! Tu pedido quedó registrado. Te avisamos cuando salga 🛵'),
        -- Diego: pide una persona.
        ('+5491100000004', 0, 'IN',  'CUSTOMER', 'Buenas, hacen pizzas sin TACC?'),
        ('+5491100000004', 1, 'IN',  'CUSTOMER', 'Prefiero hablar con alguien del local'),
        -- Martín: consulta respondida desde el panel.
        ('+5491100000007', 0, 'IN',  'CUSTOMER', 'Hola, hasta qué hora están abiertos hoy?'),
        ('+5491100000007', 1, 'OUT', 'PANEL',    'Hola Martín! Hoy hasta las 00 h. ¡Te esperamos!'),
        ('+5491100000007', 2, 'IN',  'CUSTOMER', 'Genial, gracias!')
      ) AS t(phone, ord, direction, source, body)
      WHERE phone = c.phone ORDER BY ord
    LOOP
      INSERT INTO messages (conversation_id, direction, type, body, send_status, source, created_at, updated_at, wa_timestamp)
      VALUES (conv_id, m.direction, 'TEXT', m.body, CASE WHEN m.direction = 'OUT' THEN 'READ' END, m.source,
              base + make_interval(mins => m.ord), base + make_interval(mins => m.ord), base + make_interval(mins => m.ord));
    END LOOP;

    UPDATE conversations SET
      (last_message_at, last_message_preview, last_message_direction) =
        (SELECT created_at, left(body, 200), direction FROM messages WHERE conversation_id = conv_id ORDER BY created_at DESC, id DESC LIMIT 1),
      unread_count = CASE WHEN c.needs_human THEN 2 ELSE 0 END,
      -- La IA ya "vio" todo: no intenta responder estos chats al arrancar el bot.
      ai_last_message_id = (SELECT max(id) FROM messages WHERE conversation_id = conv_id)
    WHERE id = conv_id;
  END LOOP;
END $$;
