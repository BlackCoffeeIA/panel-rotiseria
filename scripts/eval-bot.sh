#!/usr/bin/env bash
# Prueba de conversaciones con la IA REAL (el proveedor del .env; cuesta centavos) y el menú real del panel de desarrollo.
# No usa WhatsApp ni la base de desarrollo: base separada (rotiseria_eval_test) que se borra al terminar.
# Requiere el entorno levantado y la IA configurada en .env. Uso: scripts/eval-bot.sh [escenario …]
# Para comparar otro modelo sin tocar .env: OPENAI_MODEL=… AI_PRICE_INPUT_USD_PER_MTOK=… AI_PRICE_OUTPUT_USD_PER_MTOK=…
# [OPENAI_REASONING_EFFORT=…] scripts/eval-bot.sh
set -euo pipefail

cd "$(dirname "$0")/.."

TEST_DB="rotiseria_eval_test"
DC=(docker compose --progress quiet -f compose.yml -f compose.dev.yml)

admin_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres \
    sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "$1"' _ "$1"
}

cleanup() { admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" >/dev/null 2>&1 || true; }
trap cleanup EXIT

admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)"
admin_sql "CREATE DATABASE $TEST_DB"
"${DC[@]}" run --rm -T -e PGDATABASE="$TEST_DB" migrate up >/dev/null

override=()
for var in OPENAI_BASE_URL OPENAI_MODEL OPENAI_REASONING_EFFORT AI_PRICE_INPUT_USD_PER_MTOK AI_PRICE_OUTPUT_USD_PER_MTOK; do
  if [[ -n "${!var:-}" ]]; then override+=(-e "$var=${!var}"); fi
done

"${DC[@]}" run --rm --no-deps -T -e PGDATABASE="$TEST_DB" -e REDIS_DB=15 -e LOG_LEVEL=silent "${override[@]}" \
  bot npx tsx test/eval/ai-eval.ts "$@"
