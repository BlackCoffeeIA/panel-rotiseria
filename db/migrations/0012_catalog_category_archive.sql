-- 0012_catalog_category_archive
-- Borrar categorías. Es una baja lógica, como los productos archivados: la
-- categoría desaparece del panel y del menú, pero la fila queda para que reportes, historial y productos archivados
-- sigan mostrando su nombre. El panel exige pasar antes sus productos a otra categoría.
-- La app sigue sin poder hacer DELETE sobre categories.

ALTER TABLE categories ADD COLUMN archived_at TIMESTAMPTZ;

-- Una categoría borrada no ocupa su nombre: se puede volver a crear otra con el mismo nombre.
DROP INDEX categories_slug_key;
DROP INDEX categories_name_key;
CREATE UNIQUE INDEX categories_slug_key ON categories (slug) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX categories_name_key ON categories (lower(name)) WHERE archived_at IS NULL;
