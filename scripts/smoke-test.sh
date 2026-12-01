#!/usr/bin/env bash
# Smoke test de la infraestructura local.
# Uso: scripts/smoke-test.sh            -> valida configuración de Compose (dev y prod)
#      scripts/smoke-test.sh --services -> además verifica postgres, redis (AOF), migraciones y rol de app
set -euo pipefail

cd "$(dirname "$0")/.."

DEV=(docker compose -f compose.yml -f compose.dev.yml)
PROD=(docker compose -f compose.yml -f compose.prod.yml)
LOCAL=(docker compose -f compose.yml -f compose.local.yml)

echo "== Variables de entorno"
scripts/check-env.sh .env

echo "== Configuración Compose (dev)"
"${DEV[@]}" config --quiet
echo "ok"

echo "== Configuración Compose (prod)"
# Solo valida la sintaxis: en una PC de desarrollo no hay dominio, se usa uno de prueba.
PANEL_DOMAIN="${PANEL_DOMAIN:-localhost}" "${PROD[@]}" config --quiet
echo "ok"

echo "== Configuración Compose (PC del negocio)"
"${LOCAL[@]}" config --quiet
echo "ok"

if [[ "${1:-}" == "--services" ]]; then
  echo "== PostgreSQL"
  "${DEV[@]}" exec -T postgres sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

  echo "== Redis"
  "${DEV[@]}" exec -T redis redis-cli ping
  aof="$("${DEV[@]}" exec -T redis redis-cli config get appendonly | tail -n1 | tr -d '\r')"
  [[ "$aof" == "yes" ]] && echo "AOF activo" || { echo "ERROR: AOF desactivado" >&2; exit 1; }

  echo "== Esquema y rol de aplicación"
  "${DEV[@]}" --progress quiet run --rm -T migrate verify

  echo "== Panel"
  if [[ -n "$("${DEV[@]}" ps -q panel 2>/dev/null)" ]]; then
    "${DEV[@]}" exec -T panel node -e \
      "fetch('http://127.0.0.1:3000/api/health').then(async r=>{const b=await r.json();console.log('panel:',b.status,'· esquema',b.schema.current);process.exit(r.ok?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})"
  else
    echo "panel no está en ejecución (omitido)"
  fi
fi

echo "Smoke test OK"
