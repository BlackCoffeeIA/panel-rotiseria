#!/usr/bin/env bash
# Restaura una copia hecha con scripts/backup.sh.
#
#   scripts/restore.sh --verify backups/AAAA-MM-DD_HHMMSS   # prueba la copia SIN tocar nada: la restaura en una base
#                                                           # y un volumen temporales, compara filas e imágenes, y borra
#   scripts/restore.sh backups/AAAA-MM-DD_HHMMSS            # restauración REAL: reemplaza la base y las imágenes actuales
#
# La restauración real pide escribir RESTAURAR, hace antes una copia de lo actual (por si acaso), detiene panel y bot,
# restaura base e imágenes, aplica migraciones pendientes (si la copia es de una versión anterior) y vuelve a levantar.
# Copias cifradas: hace falta la misma BACKUP_ENCRYPTION_KEY del .env con la que se hicieron.
set -euo pipefail
umask 077

cd "$(dirname "$0")/.."

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

MODE=restore
if [[ "${1:-}" == "--verify" ]]; then MODE=verify; shift; fi
SRC="${1:-}"
[[ -n "$SRC" && -d "$SRC" ]] || die "uso: scripts/restore.sh [--verify] backups/AAAA-MM-DD_HHMMSS"
SRC="$(cd "$SRC" && pwd)"
[[ -f .env ]] || die "falta .env"

source scripts/compose-env.sh
KEY="${BACKUP_ENCRYPTION_KEY:-$(env_value BACKUP_ENCRYPTION_KEY)}"
UPLOADS_VOLUME="${PROJECT}_uploads"

echo "== Revisando la copia $(basename "$SRC")"
(cd "$SRC" && sha256sum --quiet -c SHA256SUMS) || die "la copia está dañada o incompleta (no coinciden las sumas SHA256)"
grep -q '^schema_version=' "$SRC/manifest.txt" || die "falta manifest.txt"
manifest() { grep -E "^$1=" "$SRC/manifest.txt" | cut -d= -f2-; }

WORK="$(mktemp -d)"
cleanup_work() { rm -rf "$WORK"; }
trap cleanup_work EXIT

# Deja db.dump y uploads.tar.gz descifrados en $WORK.
for name in db.dump uploads.tar.gz; do
  if [[ -f "$SRC/$name.enc" ]]; then
    [[ -n "$KEY" ]] || die "la copia está cifrada: falta BACKUP_ENCRYPTION_KEY en .env"
    BACKUP_ENCRYPTION_KEY="$KEY" openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_KEY \
      -in "$SRC/$name.enc" -out "$WORK/$name" 2>/dev/null || die "no se pudo descifrar $name (¿clave distinta?)"
  else
    cp "$SRC/$name" "$WORK/$name"
  fi
done
tar -tzf "$WORK/uploads.tar.gz" >/dev/null || die "uploads.tar.gz está dañado"

"${DC[@]}" exec -T postgres pg_isready -q </dev/null || die "la base no responde (¿están levantados los contenedores?)"

admin_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres \
    sh -c 'psql -X -q -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${2:-postgres}" -c "$1"' _ "$1" "${2:-postgres}" </dev/null
}

# pg_restore dentro del contenedor (misma versión de Postgres). Sin dueños: todo queda del rol dueño de esta
# instalación; los permisos del rol de aplicación sí se restauran (el rol se crea antes si no existe).
restore_db() {
  local db="$1"
  admin_sql "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rotiseria_app_rw') THEN CREATE ROLE rotiseria_app_rw NOLOGIN; END IF; END \$\$"
  "${DC[@]}" exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$1" --clean --if-exists --no-owner --single-transaction --exit-on-error' _ "$db" \
    < "$WORK/db.dump"
}

# Los archivos quedan del usuario `node` (uid 1000), con el que corre el panel en producción. En desarrollo el panel
# corre como root y los lee igual. Sin esto, una copia hecha en desarrollo daría 404 en producción.
restore_uploads() {
  local volume="$1"
  docker run --rm -i -v "$volume":/data postgres:16-alpine sh -c \
    'find /data -mindepth 1 -delete && tar -xzf - -C /data && chown -R 1000:1000 /data' < "$WORK/uploads.tar.gz"
}

# Compara filas por tabla y cantidad de imágenes con lo anotado al hacer la copia.
compare() {
  local db="$1" volume="$2" problems=0 checked=0 expected actual table
  while IFS='=' read -r key expected; do
    table="${key#rows.}"
    actual="$(admin_sql "SELECT count(*) FROM public.\"$table\"" "$db")"
    checked=$((checked + 1))
    if [[ "$actual" != "$expected" ]]; then
      echo "   ✘ $table: esperaba $expected filas, hay $actual"; problems=$((problems + 1))
    fi
  done < <(grep '^rows\.' "$SRC/manifest.txt")
  actual="$(docker run --rm -v "$volume":/data:ro postgres:16-alpine sh -c 'find /data -type f | wc -l' </dev/null)"
  expected="$(manifest uploads_files)"
  if [[ "$actual" != "$expected" ]]; then echo "   ✘ imágenes: esperaba $expected, hay $actual"; problems=$((problems + 1)); fi
  echo "   tablas comparadas: $checked de $(grep -c '^rows\.' "$SRC/manifest.txt"), imágenes: $actual"
  return "$problems"
}

if [[ "$MODE" == verify ]]; then
  TEST_DB="rotiseria_restore_test"
  TEST_VOLUME="${PROJECT}_restore_test_uploads"
  cleanup_verify() {
    admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" >/dev/null 2>&1 || true
    docker volume rm -f "$TEST_VOLUME" >/dev/null 2>&1 || true
    cleanup_work
  }
  trap cleanup_verify EXIT
  echo "== Restaurando en base y volumen temporales (no se toca nada real)"
  admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)"
  admin_sql "CREATE DATABASE $TEST_DB"
  docker volume create "$TEST_VOLUME" >/dev/null
  restore_db "$TEST_DB"
  restore_uploads "$TEST_VOLUME"
  echo "== Comparando con la copia"
  if compare "$TEST_DB" "$TEST_VOLUME"; then
    echo "Resultado: la copia $(basename "$SRC") se puede restaurar completa (esquema $(manifest schema_version))."
  else
    die "la copia restaurada no coincide con lo anotado al hacerla"
  fi
  exit 0
fi

echo
echo "ATENCIÓN: esto REEMPLAZA la base de datos y las imágenes actuales por las de la copia"
echo "  $(basename "$SRC")  (hecha el $(manifest created_at), esquema $(manifest schema_version))"
echo "Antes se guarda una copia de lo actual en la carpeta de backups."
read -r -p "Para seguir escribí RESTAURAR: " answer || answer=""
[[ "$answer" == "RESTAURAR" ]] || die "cancelado: no se cambió nada"

echo "== Copia de seguridad de lo actual (por si acaso)"
scripts/backup.sh

echo "== Deteniendo panel y bot"
"${DC[@]}" stop panel bot >/dev/null 2>&1 || true

echo "== Restaurando base de datos"
DB="$("${DC[@]}" exec -T postgres sh -c 'printf %s "$POSTGRES_DB"' </dev/null)"
restore_db "$DB"
echo "== Restaurando imágenes"
restore_uploads "$UPLOADS_VOLUME"

echo "== Migraciones pendientes y permisos del rol de aplicación"
"${DC[@]}" run --rm -T migrate up
"${DC[@]}" run --rm -T migrate verify

echo "== Comparando con la copia"
compare "$DB" "$UPLOADS_VOLUME" || echo "   (diferencias esperables si se aplicaron migraciones nuevas que agregan datos)"

echo "== Levantando panel y bot"
"${DC[@]}" start panel bot >/dev/null 2>&1 || echo "   Levantalos con: docker compose ... up -d (como siempre)"
echo "Restauración terminada."
