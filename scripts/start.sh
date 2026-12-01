#!/usr/bin/env bash
# Prende el sistema (cualquier instalación: PC, servidor, demo o desarrollo) y aplica las actualizaciones pendientes
# de la base de datos antes de prender el panel y el bot.
#
#   scripts/start.sh
#
# En una PC o un servidor no hace falta usarlo todos los días: el sistema se prende solo con Docker.
# Para instalar o actualizar a una versión nueva del código: scripts/update.sh.
set -euo pipefail

cd "$(dirname "$0")/.."
[[ -f .env ]] || { echo "ERROR: falta .env. Crealo con: scripts/setup.sh" >&2; exit 1; }
source scripts/compose-env.sh
scripts/check-env.sh .env >/dev/null || { scripts/check-env.sh .env; exit 1; }

echo "== Base de datos"
"${DC[@]}" up -d --wait postgres redis
"${DC[@]}" run --rm -T migrate up </dev/null

echo "== Prendiendo todo (la primera vez puede tardar varios minutos)"
"${DC[@]}" up -d --wait --remove-orphans

echo
print_panel_addresses
print_first_admin
