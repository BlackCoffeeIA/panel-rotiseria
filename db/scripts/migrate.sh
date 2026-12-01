#!/usr/bin/env bash
# Migraciones SQL versionadas del panel.
#
# Se ejecuta dentro del servicio efímero `migrate` (imagen postgres:16-alpine):
#   docker compose -f compose.yml -f compose.dev.yml run --rm migrate [comando]
#
# Comandos:
#   up       (por defecto) prepara el rol de aplicación y aplica las migraciones pendientes
#   status   muestra migraciones aplicadas, pendientes y alteradas
#   verify   falla si hay pendientes/alteradas o si el rol de aplicación no puede conectarse
#   seed     carga datos DEMO de db/seeds/dev (solo con APP_ENV=development)
#
# Variables: PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE (rol dueño),
#            APP_DB_USER, APP_DB_PASSWORD, APP_ENV, MIGRATIONS_DIR, SEEDS_DIR.
set -euo pipefail

MIGRATIONS_DIR="${MIGRATIONS_DIR:-/db/migrations}"
SEEDS_DIR="${SEEDS_DIR:-/db/seeds/dev}"
APP_GROUP_ROLE="rotiseria_app_rw"   # rol sin login creado en 0001_core_base.sql
LOCK_ID=727274                     # advisory lock para evitar ejecuciones concurrentes
NAME_PATTERN='^[0-9]{4}_[a-z0-9_]+\.sql$'

PSQL=(psql -X -q -v ON_ERROR_STOP=1 --no-psqlrc)
# Oculta NOTICEs informativos ("ya existe", etc.); los errores se siguen mostrando.
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"

log() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

require_env() {
  local var
  for var in "$@"; do
    [[ -n "${!var:-}" ]] || die "falta la variable $var"
  done
}

wait_for_db() {
  local i
  for i in $(seq 1 30); do
    if pg_isready -q; then return 0; fi
    sleep 1
  done
  die "PostgreSQL no responde en ${PGHOST:-localhost}:${PGPORT:-5432}"
}

# Lista de migraciones ordenada, validando nombres y versiones únicas.
migration_files() {
  local f base seen=""
  [[ -d "$MIGRATIONS_DIR" ]] || die "no existe $MIGRATIONS_DIR"
  for f in "$MIGRATIONS_DIR"/*.sql; do
    [[ -e "$f" ]] || continue
    base="$(basename "$f")"
    [[ "$base" =~ $NAME_PATTERN ]] || die "nombre inválido: $base (formato NNNN_modulo_descripcion.sql)"
    case " $seen " in *" ${base:0:4} "*) die "versión duplicada: ${base:0:4}" ;; esac
    seen="$seen ${base:0:4}"
    printf '%s\n' "$f"
  done | sort
}

checksum() { sha256sum "$1" | cut -d' ' -f1; }

ensure_history_table() {
  "${PSQL[@]}" <<'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  checksum   TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
SQL
}

# Devuelve "version|checksum" de las migraciones aplicadas.
applied_rows() {
  "${PSQL[@]}" -At -F '|' -c "SELECT version, checksum FROM schema_migrations ORDER BY version"
}

# Crea/actualiza el rol de login de la aplicación y lo asocia al rol de permisos.
# La contraseña viaja como variable de psql: no queda en el historial ni en los argumentos.
ensure_app_role() {
  require_env APP_DB_USER APP_DB_PASSWORD
  "${PSQL[@]}" -v app_user="$APP_DB_USER" -v app_password="$APP_DB_PASSWORD" \
    -v app_group="$APP_GROUP_ROLE" -v db_name="$PGDATABASE" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'app_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user') \gexec
ALTER ROLE :"app_user" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'app_password';
GRANT CONNECT ON DATABASE :"db_name" TO :"app_user";
SELECT format('GRANT %I TO %I', :'app_group', :'app_user')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_group') \gexec
SQL
}

apply_migration() {
  local file="$1" base version sum
  base="$(basename "$file")"
  version="${base:0:4}"
  sum="$(checksum "$file")"
  log "  → aplicando $base"
  # Una transacción por archivo: lock, control de doble aplicación, SQL y registro en el historial.
  # Los archivos de migración NO deben contener BEGIN/COMMIT.
  "${PSQL[@]}" --single-transaction -v version="$version" -v name="$base" -v sum="$sum" \
    -v lock_id="$LOCK_ID" -v file="$file" <<'SQL'
SELECT pg_advisory_xact_lock(:lock_id) \g /dev/null
SELECT set_config('migrate.version', :'version', true) \g /dev/null
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE version = current_setting('migrate.version')) THEN
    RAISE EXCEPTION 'la migración % ya fue aplicada por otra ejecución', current_setting('migrate.version');
  END IF;
END $$;
\i :file
INSERT INTO schema_migrations (version, name, checksum) VALUES (:'version', :'name', :'sum');
SQL
}

# Compara archivos vs. historial. Imprime el estado y deja contadores en variables globales.
compute_status() {
  local quiet="${1:-}" file base version sum applied_sum
  declare -A applied=()
  local row
  while IFS='|' read -r v s; do
    [[ -n "$v" ]] && applied["$v"]="$s"
  done < <(applied_rows)

  PENDING=()
  MISMATCH=0
  local known=" "
  while IFS= read -r file; do
    base="$(basename "$file")"
    version="${base:0:4}"
    known="$known$version "
    sum="$(checksum "$file")"
    applied_sum="${applied[$version]:-}"
    if [[ -z "$applied_sum" ]]; then
      PENDING+=("$file")
      [[ -n "$quiet" ]] || log "  pendiente  $base"
    elif [[ "$applied_sum" != "$sum" ]]; then
      MISMATCH=$((MISMATCH + 1))
      log "  ALTERADA   $base (el archivo cambió después de aplicarse)"
    else
      [[ -n "$quiet" ]] || log "  aplicada   $base"
    fi
  done < <(migration_files)

  for row in "${!applied[@]}"; do
    if [[ "$known" != *" $row "* ]]; then
      MISMATCH=$((MISMATCH + 1))
      log "  FALTANTE   $row (aplicada en la base pero no existe el archivo)"
    fi
  done
}

cmd_up() {
  wait_for_db
  ensure_history_table
  compute_status quiet
  [[ "$MISMATCH" -eq 0 ]] || die "hay migraciones alteradas o faltantes; corregí con una migración nueva"
  if [[ "${#PENDING[@]}" -eq 0 ]]; then
    log "Sin migraciones pendientes."
  else
    log "Aplicando ${#PENDING[@]} migración(es):"
    local f
    for f in "${PENDING[@]}"; do apply_migration "$f"; done
  fi
  ensure_app_role
  log "Base de datos al día. Versión: $(current_version)"
}

current_version() {
  "${PSQL[@]}" -At -c "SELECT coalesce(max(version), 'ninguna') FROM schema_migrations"
}

cmd_status() {
  wait_for_db
  ensure_history_table
  log "Migraciones en ${PGDATABASE}:"
  compute_status
  log "Versión actual: $(current_version) · pendientes: ${#PENDING[@]} · problemas: $MISMATCH"
}

cmd_verify() {
  wait_for_db
  ensure_history_table
  compute_status quiet
  [[ "$MISMATCH" -eq 0 ]] || die "migraciones alteradas o faltantes"
  [[ "${#PENDING[@]}" -eq 0 ]] || die "${#PENDING[@]} migración(es) pendiente(s)"
  require_env APP_DB_USER APP_DB_PASSWORD
  # El rol de aplicación debe conectarse, leer el historial y NO poder crear tablas.
  local out
  out="$(PGUSER="$APP_DB_USER" PGPASSWORD="$APP_DB_PASSWORD" "${PSQL[@]}" -At -c \
    "SELECT max(version) FROM schema_migrations")" || die "el rol de aplicación no puede conectarse o leer schema_migrations"
  if PGUSER="$APP_DB_USER" PGPASSWORD="$APP_DB_PASSWORD" "${PSQL[@]}" -c \
      "CREATE TABLE _ddl_probe (id int)" >/dev/null 2>&1; then
    "${PSQL[@]}" -c "DROP TABLE IF EXISTS _ddl_probe" >/dev/null
    die "el rol de aplicación tiene permisos de DDL (no debería)"
  fi
  log "OK: esquema en versión $out; rol de aplicación conecta y no tiene DDL."
}

cmd_seed() {
  [[ "${APP_ENV:-}" == "development" ]] || die "seed solo se permite con APP_ENV=development (actual: '${APP_ENV:-}')"
  wait_for_db
  ensure_history_table
  compute_status quiet
  [[ "${#PENDING[@]}" -eq 0 && "$MISMATCH" -eq 0 ]] || die "aplicá las migraciones antes de cargar seeds"
  local f found=0
  for f in "$SEEDS_DIR"/*.sql; do
    [[ -e "$f" ]] || continue
    found=1
    log "  → seed $(basename "$f")"
    "${PSQL[@]}" --single-transaction -f "$f"
  done
  [[ "$found" -eq 1 ]] || log "No hay seeds en $SEEDS_DIR."
  log "Seeds DEMO cargados."
}

require_env PGDATABASE PGUSER
case "${1:-up}" in
  up)     cmd_up ;;
  status) cmd_status ;;
  verify) cmd_verify ;;
  seed)   cmd_seed ;;
  *)      die "comando desconocido: $1 (usar: up | status | verify | seed)" ;;
esac
