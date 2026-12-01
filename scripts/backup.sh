#!/usr/bin/env bash
# Copia de seguridad en este momento (base de datos + fotos y logo) en backups/AAAA-MM-DD_HHMMSS/.
# Las copias diarias las hace solo el servicio `backup` de Docker Compose; esto es para hacer una extra a mano
# (por ejemplo, antes de actualizar). La lógica está en ops/backup/backup.sh. Restaurar: scripts/restore.sh.
set -euo pipefail

cd "$(dirname "$0")/.."
[[ -f .env ]] || { echo "ERROR: falta .env" >&2; exit 1; }

source scripts/compose-env.sh

# Los archivos quedan a nombre de quien corre el script.
"${DC[@]}" run --rm --no-deps -T -e BACKUP_UID="$(id -u)" -e BACKUP_GID="$(id -g)" backup now </dev/null
