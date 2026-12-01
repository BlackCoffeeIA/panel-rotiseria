-- 0006_orders
-- Pedidos: cabecera, ítems con snapshot (nombre, variante, extras, precio), historial de estados y cobros.
-- Importes en centavos. Las reglas de transición se validan en el servidor
-- (src/lib/orders/status.ts del panel); los CHECK de esta migración son una segunda barrera.

-- Número visible del pedido (#1001, #1002…). Puede tener saltos si una transacción se deshace.
CREATE SEQUENCE order_number_seq START WITH 1001;

CREATE TABLE orders (
  id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number                 BIGINT NOT NULL DEFAULT nextval('order_number_seq'),
  customer_id            BIGINT NOT NULL REFERENCES customers (id),
  -- Snapshot del cliente al crear el pedido (el historial no cambia si se edita el cliente).
  customer_name          TEXT NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 100),
  customer_phone_e164    TEXT NOT NULL CHECK (customer_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  delivery_type          TEXT NOT NULL CHECK (delivery_type IN ('DELIVERY', 'PICKUP')),
  status                 TEXT NOT NULL DEFAULT 'NEW'
                         CHECK (status IN ('NEW', 'CONFIRMED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY',
                                           'DELIVERED', 'PICKED_UP', 'CANCELLED')),
  -- Independiente del estado de preparación. Solo cambia con un cobro registrado (order_payments).
  payment_status         TEXT NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID', 'REFUNDED')),
  -- Método de pago previsto al tomar el pedido; los cobros registran el método real.
  payment_method_code    TEXT NOT NULL REFERENCES payment_methods (code),
  paid_cents             BIGINT NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  -- Snapshot de la entrega (solo DELIVERY).
  delivery_address       TEXT CHECK (length(delivery_address) BETWEEN 1 AND 150),
  delivery_details       TEXT NOT NULL DEFAULT '' CHECK (length(delivery_details) <= 100),
  delivery_instructions  TEXT NOT NULL DEFAULT '' CHECK (length(delivery_instructions) <= 300),
  delivery_zone_id       BIGINT REFERENCES delivery_zones (id),
  delivery_zone_name     TEXT CHECK (length(delivery_zone_name) <= 80),
  kitchen_notes          TEXT NOT NULL DEFAULT '' CHECK (length(kitchen_notes) <= 500),
  cancel_reason          TEXT CHECK (length(cancel_reason) BETWEEN 1 AND 300),
  subtotal_cents         BIGINT NOT NULL CHECK (subtotal_cents >= 0),
  delivery_fee_cents     BIGINT NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
  total_cents            BIGINT NOT NULL CHECK (total_cents >= 0),
  source                 TEXT NOT NULL DEFAULT 'PANEL' CHECK (source IN ('PANEL', 'WHATSAPP')),
  -- Concurrencia optimista: cada cambio de estado o edición incrementa version (conflicto → 409).
  version                INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by             BIGINT REFERENCES users (id),
  -- Momento del último cambio de estado (cronómetros de cocina).
  status_changed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at           TIMESTAMPTZ,
  preparing_at           TIMESTAMPTZ,
  ready_at               TIMESTAMPTZ,
  out_for_delivery_at    TIMESTAMPTZ,
  delivered_at           TIMESTAMPTZ,
  picked_up_at           TIMESTAMPTZ,
  cancelled_at           TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (total_cents = subtotal_cents + delivery_fee_cents),
  -- DELIVERY lleva dirección y zona; PICKUP no lleva datos de entrega ni costo de envío.
  CHECK (
    (delivery_type = 'DELIVERY' AND delivery_address IS NOT NULL AND delivery_zone_id IS NOT NULL)
    OR (delivery_type = 'PICKUP' AND delivery_address IS NULL AND delivery_zone_id IS NULL AND delivery_fee_cents = 0)
  ),
  CHECK (status NOT IN ('OUT_FOR_DELIVERY', 'DELIVERED') OR delivery_type = 'DELIVERY'),
  CHECK (status <> 'PICKED_UP' OR delivery_type = 'PICKUP'),
  CHECK ((status = 'CANCELLED') = (cancel_reason IS NOT NULL)),
  CHECK (payment_status <> 'PAID' OR paid_cents >= total_cents)
);

ALTER SEQUENCE order_number_seq OWNED BY orders.number;

CREATE UNIQUE INDEX orders_number_key ON orders (number);
CREATE INDEX orders_status_updated_idx ON orders (status, updated_at);
CREATE INDEX orders_updated_at_idx ON orders (updated_at);
CREATE INDEX orders_created_at_idx ON orders (created_at);
CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC);

CREATE TRIGGER orders_set_updated_at
  BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Los pedidos se cancelan, nunca se borran.
REVOKE DELETE ON orders FROM rotiseria_app_rw;

-- Ítems con snapshot: un cambio de precio o nombre en el catálogo no altera pedidos existentes.
-- Se reemplazan completos al editar un pedido (solo NEW / CONFIRMED).
CREATE TABLE order_items (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id             BIGINT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id           BIGINT NOT NULL REFERENCES products (id),
  variant_id           BIGINT REFERENCES product_variants (id) ON DELETE SET NULL,
  product_type         TEXT NOT NULL CHECK (product_type IN ('SIMPLE', 'COMBO')),
  product_name         TEXT NOT NULL CHECK (length(product_name) BETWEEN 1 AND 80),
  variant_name         TEXT CHECK (length(variant_name) BETWEEN 1 AND 60),
  quantity             INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  -- Precio unitario del producto o de la variante elegida, sin extras.
  unit_price_cents     BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  -- Suma de los extras por unidad.
  extras_unit_cents    BIGINT NOT NULL DEFAULT 0 CHECK (extras_unit_cents >= 0),
  line_total_cents     BIGINT NOT NULL CHECK (line_total_cents >= 0),
  -- Composición del combo al momento del pedido: [{ "name", "variantName", "quantity" }].
  combo_components     JSONB CHECK (combo_components IS NULL OR jsonb_typeof(combo_components) = 'array'),
  sort_order           INTEGER NOT NULL DEFAULT 0,
  CHECK (line_total_cents = (unit_price_cents + extras_unit_cents) * quantity),
  CHECK ((product_type = 'COMBO') = (combo_components IS NOT NULL))
);

CREATE INDEX order_items_order_idx ON order_items (order_id, sort_order);
CREATE INDEX order_items_product_idx ON order_items (product_id);

CREATE TABLE order_item_extras (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_item_id   BIGINT NOT NULL REFERENCES order_items (id) ON DELETE CASCADE,
  extra_id        BIGINT REFERENCES product_extras (id) ON DELETE SET NULL,
  name            TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  price_cents     BIGINT NOT NULL CHECK (price_cents >= 0)
);

CREATE INDEX order_item_extras_item_idx ON order_item_extras (order_item_id);

-- Historial de estados: quién, desde dónde, anterior → nuevo. from_status NULL = creación.
CREATE TABLE order_status_history (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id        BIGINT NOT NULL REFERENCES orders (id),
  from_status     TEXT,
  to_status       TEXT NOT NULL,
  actor_user_id   BIGINT REFERENCES users (id),
  origin          TEXT NOT NULL CHECK (origin IN ('PANEL', 'KITCHEN', 'BOT', 'SYSTEM')),
  reason          TEXT CHECK (length(reason) <= 300),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_status IS DISTINCT FROM to_status)
);

CREATE INDEX order_status_history_order_idx ON order_status_history (order_id, created_at);

-- Auditoría: solo agregado.
REVOKE UPDATE, DELETE ON order_status_history FROM rotiseria_app_rw;

-- Cobros registrados. El estado de pago del pedido se deriva de la suma de cobros.
CREATE TABLE order_payments (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id             BIGINT NOT NULL REFERENCES orders (id),
  amount_cents         BIGINT NOT NULL CHECK (amount_cents > 0),
  payment_method_code  TEXT NOT NULL REFERENCES payment_methods (code),
  reference            TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 100),
  recorded_by          BIGINT NOT NULL REFERENCES users (id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX order_payments_order_idx ON order_payments (order_id, created_at);

-- Registro contable: solo agregado.
REVOKE UPDATE, DELETE ON order_payments FROM rotiseria_app_rw;
