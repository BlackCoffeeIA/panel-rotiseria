#!/usr/bin/env bash
# Suite del bot: unitarios + integración contra una base SEPARADA (rotiseria_bot_test) y la base 15 de Redis,
# con un WhatsApp simulado (no se conecta a WhatsApp). Nunca toca la base ni el Redis de desarrollo.
# Requiere postgres y redis en ejecución. Uso: scripts/test-bot.sh [args de vitest]
set -euo pipefail

cd "$(dirname "$0")/.."

TEST_DB="rotiseria_bot_test"
DC=(docker compose --progress quiet -f compose.yml -f compose.dev.yml)

admin_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres \
    sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "$1"' _ "$1"
}

cleanup() { admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "== Preparando $TEST_DB"
admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)"
admin_sql "CREATE DATABASE $TEST_DB"
"${DC[@]}" run --rm -T -e PGDATABASE="$TEST_DB" migrate up

echo "== Vitest del bot (unitarios + integración)"
"${DC[@]}" run --rm --no-deps -T -e PGDATABASE="$TEST_DB" -e REDIS_DB=15 -e NODE_ENV=test -e APP_ENV=test \
  bot npx vitest run "$@"
