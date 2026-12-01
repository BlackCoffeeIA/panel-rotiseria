#!/usr/bin/env bash
# Genera una contraseña provisoria nueva para un usuario (por ejemplo, si se perdió la del admin).
# La muestra una sola vez; al entrar, el panel pide elegir una propia. Cierra las sesiones abiertas de ese usuario.
#   scripts/reset-password.sh admin
# Usa la configuración de producción si APP_ENV=production en .env; si no, la de desarrollo.
set -euo pipefail

cd "$(dirname "$0")/.."
[[ $# -eq 1 ]] || { echo "uso: scripts/reset-password.sh <usuario>" >&2; exit 2; }
[[ -f .env ]] || { echo "ERROR: falta .env" >&2; exit 1; }

source scripts/compose-env.sh
# La imagen de producción no trae las herramientas: en producción se usa el servicio panel-tools.
service=panel
[[ "$APP_ENV_VALUE" == "production" ]] && service=panel-tools
"${DC[@]}" run --rm -T "$service" npm run -s user:create -- --username "$1" --reset-password --temporary </dev/null
