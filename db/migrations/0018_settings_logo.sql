-- 0018_settings_logo
-- Cada negocio sube su logo desde Configuración. Se guarda en el volumen de uploads
-- (subcarpeta branding/) con un nombre aleatorio generado por el servidor; NULL = logo genérico del panel.

ALTER TABLE business_settings
  ADD COLUMN logo_file TEXT CHECK (logo_file ~ '^[a-f0-9]{32}\.(jpg|png|webp)$');
