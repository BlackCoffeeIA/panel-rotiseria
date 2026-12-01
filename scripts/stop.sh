#!/usr/bin/env bash
# Apaga el sistema. Los datos quedan guardados (pedidos, clientes, productos, imágenes y la sesión de WhatsApp).
# Para volver a prenderlo: scripts/start.sh
#
#   scripts/stop.sh
set -euo pipefail

cd "$(dirname "$0")/.."
[[ -f .env ]] || { echo "ERROR: falta .env" >&2; exit 1; }
source scripts/compose-env.sh
"${DC[@]}" down
echo "Sistema apagado. Los datos quedan guardados. Para prenderlo: scripts/start.sh"
