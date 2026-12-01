#!/bin/sh
# Copias de seguridad de la base y de las imágenes subidas. Corre dentro del servicio `backup` de Docker Compose.
#
#   backup.sh daemon   (por defecto) una copia por día: revisa cada 10 minutos y, si todavía no hay copia de hoy,
#                      la hace. Si la PC estuvo apagada, la copia sale apenas vuelve a levantarse el sistema.
#   backup.sh now      una copia en este momento (lo usa scripts/backup.sh).
#
# Cada copia (/backups/AAAA-MM-DD_HHMMSS/):
#   db.dump        base completa (pg_dump formato custom; se restaura con scripts/restore.sh)
#   uploads.tar.gz fotos de productos y logo
#   manifest.txt   fecha, versión del esquema, filas por tabla y cantidad de imágenes (restore.sh --verify las compara)
#   SHA256SUMS     sumas para detectar archivos dañados
# Con BACKUP_ENCRYPTION_KEY, db.dump y uploads.tar.gz se guardan cifrados (.enc, AES-256, openssl).
# No incluye la sesión de WhatsApp (se vuelve a vincular con el QR) ni Redis (solo datos temporales).
set -eu
umask 077

DIR=/backups
KEEP="${BACKUP_KEEP:-14}"
KEY="${BACKUP_ENCRYPTION_KEY:-}"
OWNER="${BACKUP_UID:-1000}:${BACKUP_GID:-1000}"

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }

check_config() {
  case "$KEEP" in '' | *[!0-9]* | 0) log "ERROR: BACKUP_KEEP tiene que ser un número mayor que 0"; exit 1 ;; esac
  if [ -n "$KEY" ] && [ "${#KEY}" -lt 16 ]; then log "ERROR: BACKUP_ENCRYPTION_KEY tiene que tener 16 caracteres o más"; exit 1; fi
}

psql_q() { psql -X -q -At -v ON_ERROR_STOP=1 -c "$1"; }

# La clave viaja por variable de entorno, nunca en la línea de comandos.
encrypt() {
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_ENCRYPTION_KEY -in "$1" -out "$1.enc"
  rm -f "$1"
}

# Dentro de `backup_once || …` el shell ignora `set -e`: cada paso se chequea a mano.
fail() { rm -rf "$partial"; log "ERROR: $1"; return 1; }

backup_once() {
  stamp="$(date +%Y-%m-%d_%H%M%S)"
  partial="$DIR/.$stamp.partial"
  rm -rf "$partial"
  mkdir -p "$partial"

  if ! pg_dump -Fc -f "$partial/db.dump" || [ ! -s "$partial/db.dump" ]; then fail "no se pudo copiar la base"; return 1; fi
  tar -czf "$partial/uploads.tar.gz" -C /uploads . || { fail "no se pudieron copiar las imágenes"; return 1; }
  uploads_files="$(find /uploads -type f | wc -l | tr -d ' ')"
  schema="$(psql_q "SELECT max(version) FROM schema_migrations")" || { fail "no se pudo leer la versión del esquema"; return 1; }
  rows="$(psql_q "SELECT 'rows.' || relname || '=' || n FROM (
      SELECT c.relname, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text AS n
        FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
       WHERE s.nspname = 'public' AND c.relkind = 'r') t ORDER BY relname")" || { fail "no se pudieron contar las filas"; return 1; }

  # Filas por tabla: restore.sh --verify las compara con la base restaurada.
  printf 'created_at=%s\nschema_version=%s\nencrypted=%s\nuploads_files=%s\n%s\n' "$(date -Iseconds)" "$schema" \
    "$([ -n "$KEY" ] && echo yes || echo no)" "$uploads_files" "$rows" > "$partial/manifest.txt"

  if [ -n "$KEY" ]; then
    { encrypt "$partial/db.dump" && encrypt "$partial/uploads.tar.gz"; } || { fail "no se pudo cifrar"; return 1; }
  fi
  (cd "$partial" && sha256sum -- * > SHA256SUMS) || { fail "no se pudieron calcular las sumas"; return 1; }

  mv "$partial" "$DIR/$stamp" || { fail "no se pudo guardar la copia"; return 1; }
  # Del usuario de la PC (no de root), para poder copiarlas, restaurarlas o borrarlas sin sudo.
  chown "$OWNER" "$DIR" 2>/dev/null || true
  chown -R "$OWNER" "$DIR/$stamp" 2>/dev/null || true
  log "copia lista: $stamp ($(du -sh "$DIR/$stamp" | cut -f1), $uploads_files imágenes$([ -z "$KEY" ] && echo ', SIN cifrar'))"

  # Rotación: solo carpetas con nombre de fecha hechas por este servicio; nunca otra cosa.
  find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9]' \
    | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
      rm -rf -- "$old"
      log "borrada copia vieja: $(basename "$old")"
    done
}

check_config
mkdir -p "$DIR"
# Restos de una copia cortada a la mitad (apagón, reinicio).
find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '.*.partial' -exec rm -rf {} + 2>/dev/null || true

case "${1:-daemon}" in
  now)
    backup_once
    ;;
  daemon)
    if [ "${BACKUP_ENABLED:-true}" = "false" ]; then
      log "copias automáticas apagadas (BACKUP_ENABLED=false)"
      while :; do sleep 3600; done
    fi
    log "copias automáticas: una por día, se conservan las últimas $KEEP$([ -z "$KEY" ] && echo ' (SIN cifrar: falta BACKUP_ENCRYPTION_KEY)')"
    while :; do
      today="$(date +%Y-%m-%d)"
      if ! ls -d "$DIR/${today}_"* >/dev/null 2>&1; then
        if pg_isready -q; then backup_once || log "se reintenta en 10 minutos"; fi
      fi
      sleep 600
    done
    ;;
  *)
    echo "uso: backup.sh [daemon|now]" >&2
    exit 2
    ;;
esac
