-- 0017_auth_must_change_password
-- Contraseñas provisorias. El primer administrador que crea el panel al instalarse y
-- las contraseñas que un ADMIN asigna a otra persona son provisorias: hasta elegir una propia, el servidor solo deja
-- usar el cambio de contraseña, "quién soy" y cerrar sesión.

ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT false;
