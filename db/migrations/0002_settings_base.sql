-- 0002_settings_base
-- Configuración del negocio: datos generales, horarios, zonas de envío,
-- métodos de pago y plantillas de mensajes.
-- Importes en centavos.

-- Fila única con la configuración general.
CREATE TABLE business_settings (
  id                        SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  business_name             TEXT NOT NULL DEFAULT '' CHECK (length(business_name) <= 120),
  address                   TEXT NOT NULL DEFAULT '' CHECK (length(address) <= 200),
  phone                     TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  description               TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  timezone                  TEXT NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  currency                  TEXT NOT NULL DEFAULT 'ARS' CHECK (currency = 'ARS'),
  min_order_cents           BIGINT NOT NULL DEFAULT 0 CHECK (min_order_cents >= 0),
  prep_time_minutes         INTEGER NOT NULL DEFAULT 25 CHECK (prep_time_minutes BETWEEN 1 AND 240),
  delivery_time_minutes     INTEGER NOT NULL DEFAULT 40 CHECK (delivery_time_minutes BETWEEN 1 AND 240),
  pickup_enabled            BOOLEAN NOT NULL DEFAULT true,
  delivery_enabled          BOOLEAN NOT NULL DEFAULT true,
  manual_confirmation       BOOLEAN NOT NULL DEFAULT true,
  -- Flag guardado sin lógica de cobro en v1.
  deposit_for_large_orders  BOOLEAN NOT NULL DEFAULT false,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER business_settings_set_updated_at
  BEFORE UPDATE ON business_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- La fila siempre existe; la aplicación solo la actualiza.
INSERT INTO business_settings (id) VALUES (1);
REVOKE INSERT, DELETE ON business_settings FROM rotiseria_app_rw;

-- Horarios de atención. day_of_week: 0 = domingo … 6 = sábado (como EXTRACT(DOW)).
-- closes_at <= opens_at significa que cierra al día siguiente (p. ej. 18:00 → 01:00).
CREATE TABLE business_hours (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day_of_week  SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  opens_at     TIME NOT NULL,
  closes_at    TIME NOT NULL,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (opens_at <> closes_at)
);

CREATE INDEX business_hours_day_idx ON business_hours (day_of_week);

CREATE TRIGGER business_hours_set_updated_at
  BEFORE UPDATE ON business_hours
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Zonas de envío con costo y tiempo estimado.
CREATE TABLE delivery_zones (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name               TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  fee_cents          BIGINT NOT NULL CHECK (fee_cents >= 0),
  estimated_minutes  INTEGER NOT NULL CHECK (estimated_minutes BETWEEN 1 AND 240),
  is_active          BOOLEAN NOT NULL DEFAULT true,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX delivery_zones_name_key ON delivery_zones (lower(name));

CREATE TRIGGER delivery_zones_set_updated_at
  BEFORE UPDATE ON delivery_zones
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Métodos de pago: catálogo fijo por código; el negocio solo habilita/deshabilita.
CREATE TABLE payment_methods (
  code        TEXT PRIMARY KEY CHECK (code ~ '^[A-Z_]{2,40}$'),
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  is_enabled  BOOLEAN NOT NULL DEFAULT true,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER payment_methods_set_updated_at
  BEFORE UPDATE ON payment_methods
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO payment_methods (code, name, is_enabled, sort_order) VALUES
  ('CASH',         'Efectivo',               true,  1),
  ('TRANSFER',     'Transferencia bancaria', true,  2),
  ('MERCADO_PAGO', 'Mercado Pago',           true,  3),
  ('CARD',         'Tarjeta de débito/crédito', false, 4);

REVOKE INSERT, DELETE ON payment_methods FROM rotiseria_app_rw;

-- Plantillas de mensajes de WhatsApp. Variables entre llaves: {nombre}, {pedido}, {negocio}.
CREATE TABLE message_templates (
  code        TEXT PRIMARY KEY CHECK (code ~ '^[A-Z_]{2,60}$'),
  description TEXT NOT NULL,
  body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  is_enabled  BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER message_templates_set_updated_at
  BEFORE UPDATE ON message_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Textos por defecto, editables desde Configuración.
INSERT INTO message_templates (code, description, body) VALUES
  ('WELCOME',
   'Mensaje de bienvenida al iniciar una conversación',
   '¡Hola! Bienvenido a {negocio}. ¿En qué podemos ayudarte? Podés consultar el menú o hacer un pedido.'),
  ('ORDER_CONFIRMED',
   'Pedido confirmado',
   '¡Gracias {nombre}! Confirmamos tu pedido #{pedido}. Te avisamos cuando esté listo.'),
  ('ORDER_PREPARING',
   'Pedido en preparación',
   'Tu pedido #{pedido} ya está en preparación.'),
  ('ORDER_READY_PICKUP',
   'Pedido listo para retirar (solo retiro en local)',
   '¡{nombre}, tu pedido #{pedido} está listo para retirar!'),
  ('ORDER_OUT_FOR_DELIVERY',
   'Pedido salió a reparto (solo delivery)',
   '¡{nombre}, tu pedido #{pedido} salió a reparto! En breve llega a tu domicilio.');

REVOKE INSERT, DELETE ON message_templates FROM rotiseria_app_rw;
