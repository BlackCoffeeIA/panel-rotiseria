-- 0005_customers
-- Clientes con teléfono normalizado (E.164) y direcciones de entrega.
-- Total gastado, cantidad de pedidos y segmentos se calculan desde `orders`, no se guardan.

CREATE TABLE customers (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name    TEXT NOT NULL CHECK (length(full_name) BETWEEN 1 AND 100),
  -- E.164: + y 8 a 15 dígitos (p. ej. +5491123456789). Normalizado por el servidor.
  phone_e164   TEXT NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email        TEXT CHECK (email IS NULL OR (length(email) <= 120 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  notes        TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  version      INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX customers_phone_key ON customers (phone_e164);
CREATE INDEX customers_name_idx ON customers (lower(full_name));
CREATE INDEX customers_created_at_idx ON customers (created_at DESC);

CREATE TRIGGER customers_set_updated_at
  BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- La baja de datos personales (derecho de supresión) se implementará como anonimización auditada.
REVOKE DELETE ON customers FROM rotiseria_app_rw;

CREATE TABLE customer_addresses (
  id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id            BIGINT NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  label                  TEXT NOT NULL DEFAULT '' CHECK (length(label) <= 40),
  street                 TEXT NOT NULL CHECK (length(street) BETWEEN 1 AND 150),
  details                TEXT NOT NULL DEFAULT '' CHECK (length(details) <= 100),
  delivery_instructions  TEXT NOT NULL DEFAULT '' CHECK (length(delivery_instructions) <= 300),
  zone_id                BIGINT REFERENCES delivery_zones (id),
  is_default             BOOLEAN NOT NULL DEFAULT false,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX customer_addresses_customer_idx ON customer_addresses (customer_id);
-- Como máximo una dirección principal por cliente.
CREATE UNIQUE INDEX customer_addresses_default_key ON customer_addresses (customer_id) WHERE is_default;

CREATE TRIGGER customer_addresses_set_updated_at
  BEFORE UPDATE ON customer_addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
