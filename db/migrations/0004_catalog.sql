-- 0004_catalog
-- Catálogo: categorías, productos (simples y combos/promos), variantes, extras,
-- componentes de combos e historial de precios. Importes en centavos.
-- Los combos/promos son productos de tipo COMBO.

CREATE TABLE categories (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  slug        TEXT NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX categories_slug_key ON categories (slug);
CREATE UNIQUE INDEX categories_name_key ON categories (lower(name));

CREATE TRIGGER categories_set_updated_at
  BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Las categorías se desactivan, no se borran.
REVOKE DELETE ON categories FROM rotiseria_app_rw;

-- Categorías iniciales pedidas por el negocio (editables desde el panel).
INSERT INTO categories (name, slug, sort_order) VALUES
  ('Pizzas',    'pizzas',    1),
  ('Empanadas', 'empanadas', 2),
  ('Minutas',   'minutas',   3),
  ('Bebidas',   'bebidas',   4),
  ('Promos',    'promos',    5);

CREATE TABLE products (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id          BIGINT NOT NULL REFERENCES categories (id),
  product_type         TEXT NOT NULL DEFAULT 'SIMPLE' CHECK (product_type IN ('SIMPLE', 'COMBO')),
  name                 TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description          TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  ingredients          TEXT NOT NULL DEFAULT '' CHECK (length(ingredients) <= 500),
  -- Nombre de archivo generado por el servidor dentro del volumen de uploads (nunca una ruta del cliente).
  image_file           TEXT CHECK (image_file ~ '^[a-f0-9]{32}\.(jpg|png|webp)$'),
  base_price_cents     BIGINT NOT NULL CHECK (base_price_cents >= 0 AND base_price_cents <= 100000000),
  is_available         BOOLEAN NOT NULL DEFAULT true,
  is_featured          BOOLEAN NOT NULL DEFAULT false,
  is_visible_whatsapp  BOOLEAN NOT NULL DEFAULT true,
  sort_order           INTEGER NOT NULL DEFAULT 0,
  -- Baja lógica: un producto archivado no se ofrece pero se conserva para el historial de pedidos.
  archived_at          TIMESTAMPTZ,
  -- Control de concurrencia optimista: cada edición incrementa version (conflicto → 409).
  version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX products_category_idx ON products (category_id) WHERE archived_at IS NULL;
-- Nombre único por categoría entre productos vigentes.
CREATE UNIQUE INDEX products_category_name_key ON products (category_id, lower(name)) WHERE archived_at IS NULL;

CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

REVOKE DELETE ON products FROM rotiseria_app_rw;

-- Tamaños / variantes con precio propio (Porción, Mediana, Grande, Docena…).
CREATE TABLE product_variants (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id    BIGINT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  price_cents   BIGINT NOT NULL CHECK (price_cents >= 0 AND price_cents <= 100000000),
  is_available  BOOLEAN NOT NULL DEFAULT true,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX product_variants_name_key ON product_variants (product_id, lower(name));

CREATE TRIGGER product_variants_set_updated_at
  BEFORE UPDATE ON product_variants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Extras opcionales por producto (Aceitunas, Rúcula, Jamón…).
CREATE TABLE product_extras (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id    BIGINT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  price_cents   BIGINT NOT NULL CHECK (price_cents >= 0 AND price_cents <= 100000000),
  is_available  BOOLEAN NOT NULL DEFAULT true,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX product_extras_name_key ON product_extras (product_id, lower(name));

CREATE TRIGGER product_extras_set_updated_at
  BEFORE UPDATE ON product_extras
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Composición de combos/promos: qué productos (y variante opcional) incluye y en qué cantidad.
-- Un combo no puede incluirse a sí mismo; que no incluya otros combos lo valida el servicio.
CREATE TABLE product_combo_items (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  combo_product_id  BIGINT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  item_product_id   BIGINT NOT NULL REFERENCES products (id),
  item_variant_id   BIGINT REFERENCES product_variants (id) ON DELETE SET NULL,
  quantity          INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  sort_order        INTEGER NOT NULL DEFAULT 0,
  CHECK (combo_product_id <> item_product_id)
);

CREATE INDEX product_combo_items_combo_idx ON product_combo_items (combo_product_id);
CREATE INDEX product_combo_items_item_idx ON product_combo_items (item_product_id);

-- Historial de precios (auditoría obligatoria). Solo agregado para la app.
CREATE TABLE price_history (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id       BIGINT NOT NULL REFERENCES products (id),
  entity_type      TEXT NOT NULL CHECK (entity_type IN ('PRODUCT', 'VARIANT', 'EXTRA')),
  entity_id        BIGINT NOT NULL,
  -- Nombre al momento del cambio (la variante/extra puede borrarse después).
  label            TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 150),
  old_price_cents  BIGINT CHECK (old_price_cents >= 0),
  new_price_cents  BIGINT CHECK (new_price_cents >= 0),
  changed_by       BIGINT REFERENCES users (id),
  changed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (old_price_cents IS DISTINCT FROM new_price_cents)
);

CREATE INDEX price_history_product_idx ON price_history (product_id, changed_at DESC);

REVOKE UPDATE, DELETE ON price_history FROM rotiseria_app_rw;
