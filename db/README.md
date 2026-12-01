# Base de datos

PostgreSQL 16 es la **fuente de verdad** del sistema. El esquema se gestiona solo con SQL versionado;
ningún servicio crea ni altera tablas al arrancar.

## Estructura

| Carpeta | Contenido |
|---|---|
| `migrations/` | SQL numerado e inmutable una vez aplicado en cualquier entorno compartido |
| `seeds/` | Datos demo **solo para desarrollo**, marcados como demo. Nunca datos reales |
| `scripts/` | `migrate.sh` (aplicar/verificar) |
| `tests/` | `test-migrations.sh`: migraciones y permisos sobre la base `rotiseria_test` |

## Convenciones de migraciones

- Nombre: `NNNN_modulo_descripcion.sql`, por ejemplo `0001_core_extensions.sql`, `0003_catalog_products.sql`.
- Cada archivo se aplica dentro de **una transacción**; si falla, no queda nada a medias.
- Tabla de historial `schema_migrations (version, name, checksum, applied_at)`. Si el checksum de un archivo ya aplicado cambia,
  el comando falla: los cambios se hacen siempre con una migración nueva.
- Solo hacia adelante. Los rollbacks se resuelven con una migración correctiva y, en producción, con backup previo.
- Nombres en inglés y `snake_case`; tablas en plural; claves `id BIGINT GENERATED ALWAYS AS IDENTITY`.
- Fechas: `TIMESTAMPTZ`. Dinero: `INTEGER`/`BIGINT` en **centavos** (`*_cents`). Nunca `float`/`real`.
- Estados como `TEXT` + `CHECK` (más fácil de evolucionar que `ENUM`).

## Roles de base de datos

- `POSTGRES_USER` (dueño): ejecuta migraciones. No lo usan panel ni bot.
- `rotiseria_app_rw` (sin login, creado en `0001`): agrupa los permisos DML.
- `APP_DB_USER`: rol de login usado por panel y bot; `migrate up` lo crea/actualiza y le otorga `rotiseria_app_rw`. Sin DDL.

## Comandos

```bash
alias dcdev='docker compose -f compose.yml -f compose.dev.yml'
dcdev run --rm migrate          # up: aplica pendientes y crea/actualiza el rol de aplicación
dcdev run --rm migrate status   # aplicadas, pendientes y alteradas
dcdev run --rm migrate verify   # falla si hay pendientes/alteradas o si el rol de app tiene DDL
dcdev run --rm migrate seed     # datos DEMO (solo APP_ENV=development)
db/tests/test-migrations.sh     # pruebas de integración (base rotiseria_test, se borra al final)
scripts/start.sh                # aplica las migraciones pendientes y prende todo (cualquier instalación)
```

Reglas para escribir migraciones:
- **No** incluir `BEGIN`/`COMMIT`: `migrate.sh` envuelve cada archivo en una transacción con un advisory lock.
- Tablas nuevas quedan con `SELECT/INSERT/UPDATE/DELETE` para la app por los privilegios por defecto de `0001`.
  Restringir explícitamente con `REVOKE` lo que la app no deba hacer (p. ej. `audit_log` es solo agregado).
- Toda tabla con `updated_at` lleva el trigger `set_updated_at()`.

Las copias de seguridad y su restauración están en `scripts/backup.sh` y `scripts/restore.sh` (ver el README principal).
