#!/usr/bin/env bash
# Smoke test del BOT REAL con la imagen de producción (rotiseria-bot:prod), sin vincular ningún teléfono.
# Base aparte (rotiseria_bot_e2e_test), Redis base 14 con stream propio y volumen de sesión temporal.
# Verifica: arranque sin root, señal de vida, QR generado (y nunca escrito en los logs), outbox → Redis Streams,
# caída y vuelta de Redis sin perder eventos, cola de envíos intacta sin conexión, órdenes del panel y
# reinicio ordenado. Necesita salida a internet para que WhatsApp entregue el QR.
# Detiene el contenedor de Redis unos segundos (el panel de desarrollo sigue arriba; el rate limit usa el respaldo en Postgres).
# Todo se borra al terminar. Requiere postgres/redis en ejecución y la imagen construida:
#   docker compose -f compose.yml -f compose.prod.yml build bot
set -euo pipefail

cd "$(dirname "$0")/.."

DB="rotiseria_bot_e2e_test"
CONTAINER="lc-bot-e2e"
SESSION_VOLUME="lc-bot-e2e-session"
STREAM="lc:e2e:events"
REDIS_DB=14
# Mismo nombre de proyecto que usa docker compose: variable de entorno, si no la del .env, si no el de compose.yml.
PROJECT="${COMPOSE_PROJECT_NAME:-$(grep -E '^COMPOSE_PROJECT_NAME=' .env 2>/dev/null | tail -n1 | cut -d= -f2- || true)}"
NETWORK="${PROJECT:-rotiseria-panel}_backend"
DC=(docker compose --progress quiet -f compose.yml -f compose.dev.yml)
PASS=0
FAIL=0

env_value() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2-; }

admin_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres \
    sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "$1"' _ "$1"
}
# SQL como dueño sobre la base de prueba (para simular lo que harían el panel o WhatsApp).
db_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres \
    sh -c 'psql -X -q -t -A -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -c "$2"' _ "$DB" "$1"
}
redis_cli() { "${DC[@]}" exec -T redis redis-cli -n "$REDIS_DB" "$@"; }
# Se detiene solo el contenedor de Redis: `docker compose stop redis` también detendría el panel (depende de Redis).
REDIS_CONTAINER="$("${DC[@]}" ps -q redis)"
[[ -n "$REDIS_CONTAINER" ]] || { echo "Redis no está en ejecución"; exit 1; }

cleanup() {
  docker start "$REDIS_CONTAINER" >/dev/null 2>&1 || true
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker volume rm -f "$SESSION_VOLUME" >/dev/null 2>&1 || true
  redis_cli DEL "$STREAM" "$STREAM:dead" >/dev/null 2>&1 || true
  admin_sql "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null 2>&1 || true
}
trap cleanup EXIT

ok()   { PASS=$((PASS + 1)); printf '  ✔ %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '  ✘ %s\n' "$1"; }
check() { if eval "$2"; then ok "$1"; else fail "$1"; fi; }
# Espera hasta N segundos a que la consulta SQL devuelva el valor esperado.
wait_sql() {
  local expected="$1" seconds="$2" sql="$3" value=""
  for _ in $(seq 1 "$seconds"); do
    value="$(db_sql "$sql" 2>/dev/null || true)"
    [[ "$value" == "$expected" ]] && return 0
    sleep 1
  done
  return 1
}

start_bot() {
  docker run -d --name "$CONTAINER" --network "$NETWORK" \
    -e APP_ENV=test -e TZ=America/Argentina/Buenos_Aires \
    -e PGHOST=postgres -e PGPORT=5432 -e PGDATABASE="$DB" \
    -e PGUSER="$(env_value APP_DB_USER)" -e PGPASSWORD="$(env_value APP_DB_PASSWORD)" \
    -e REDIS_HOST=redis -e REDIS_PORT=6379 -e REDIS_DB="$REDIS_DB" -e REDIS_PASSWORD="$(env_value REDIS_PASSWORD)" \
    -e EVENTS_STREAM_KEY="$STREAM" -e EVENTS_DEAD_STREAM_KEY="$STREAM:dead" \
    -e WHATSAPP_SEND_ALLOWLIST= -e WHATSAPP_NOTIFICATIONS_ENABLED=false \
    -v "$SESSION_VOLUME:/app/session" \
    rotiseria-bot:prod >/dev/null
}

insert_event() {
  db_sql "INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, idempotency_key)
          VALUES ('smoke.ping', 'smoke', $1, 'smoke:ping:$1')" >/dev/null
}

HEARTBEAT_FRESH="SELECT coalesce(bot_heartbeat_at > now() - interval '10 seconds', false) FROM whatsapp_connection_state"

echo "== Preparando base $DB"
admin_sql "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null
admin_sql "CREATE DATABASE $DB" >/dev/null
"${DC[@]}" run --rm -T -e PGDATABASE="$DB" migrate up >/dev/null
redis_cli DEL "$STREAM" "$STREAM:dead" >/dev/null
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker volume rm -f "$SESSION_VOLUME" >/dev/null 2>&1 || true

echo "== Arranque"
start_bot
check "el bot arranca y da señal de vida" 'wait_sql t 20 "$HEARTBEAT_FRESH"'
check "corre sin root (usuario node)" '[[ "$(docker exec "$CONTAINER" whoami)" == node ]]'
check "carpeta de sesión solo para el proceso (700)" '[[ "$(docker exec "$CONTAINER" stat -c %a /app/session)" == 700 ]]'
check "WhatsApp entrega un QR para vincular (estado QR_PENDING)" 'wait_sql QR_PENDING 60 "SELECT status FROM whatsapp_connection_state"'
QR="$(db_sql "SELECT coalesce(qr, '') FROM whatsapp_connection_state")"
check "el QR nunca aparece en los logs del bot" '[[ -n "$QR" ]] && ! docker logs "$CONTAINER" 2>&1 | grep -qF "$QR"'
check "los logs no muestran contraseñas de la base ni de Redis" '! docker logs "$CONTAINER" 2>&1 | grep -qF "$(env_value APP_DB_PASSWORD)" && ! docker logs "$CONTAINER" 2>&1 | grep -qF "$(env_value REDIS_PASSWORD)"'

echo "== Outbox → Redis Streams"
insert_event 1
check "un evento del outbox se publica en Redis y queda PUBLISHED" 'wait_sql PUBLISHED 15 "SELECT status FROM outbox_events WHERE aggregate_id = 1"'
check "el evento está en el stream" '[[ "$(redis_cli XLEN "$STREAM" | tr -d "\r")" -ge 1 ]]'

echo "== Cola de envíos sin WhatsApp conectado"
db_sql "WITH c AS (INSERT INTO conversations (wa_jid, phone_e164) VALUES ('5491155550199@s.whatsapp.net', '+5491155550199') RETURNING id),
             m AS (INSERT INTO messages (conversation_id, direction, body, send_status, source)
                   SELECT id, 'OUT', 'Mensaje en cola E2E', 'PENDING', 'PANEL' FROM c RETURNING id, conversation_id)
        INSERT INTO outbound_messages (idempotency_key, message_id, conversation_id, to_jid, body, kind)
        SELECT 'e2e:msg:' || id, id, conversation_id, '5491155550199@s.whatsapp.net', 'Mensaje en cola E2E', 'MANUAL' FROM m" >/dev/null
sleep 6
check "sin conexión el mensaje sigue PENDING y no consume intentos" '[[ "$(db_sql "SELECT status || '"'"'/'"'"' || attempts FROM outbound_messages")" == "PENDING/0" ]]'

echo "== Caída de Redis"
docker stop "$REDIS_CONTAINER" >/dev/null
insert_event 2
sleep 6
check "con Redis caído el evento queda PENDING (no se pierde)" '[[ "$(db_sql "SELECT status FROM outbox_events WHERE aggregate_id = 2")" == PENDING ]]'
check "el bot sigue vivo con Redis caído" '[[ "$(docker inspect -f "{{.State.Running}}" "$CONTAINER")" == true ]] && wait_sql t 10 "$HEARTBEAT_FRESH"'
docker start "$REDIS_CONTAINER" >/dev/null
for _ in $(seq 1 30); do redis_cli PING 2>/dev/null | grep -q PONG && break; sleep 1; done
check "al volver Redis el evento se publica solo" 'wait_sql PUBLISHED 75 "SELECT status FROM outbox_events WHERE aggregate_id = 2"'
check "ningún evento se publicó dos veces en la base" '[[ "$(db_sql "SELECT count(*) FROM outbox_events WHERE status = '"'"'PUBLISHED'"'"'")" == 2 ]]'

echo "== Órdenes del panel"
db_sql "UPDATE whatsapp_connection_state SET requested_action = 'RECONNECT', requested_at = now()" >/dev/null
check "el bot toma la orden de reconectar en pocos segundos" 'wait_sql "" 10 "SELECT coalesce(requested_action, '"'"''"'"') FROM whatsapp_connection_state"'
check "tras reconectar vuelve a ofrecer un QR" 'wait_sql QR_PENDING 60 "SELECT status FROM whatsapp_connection_state"'

echo "== Reinicio ordenado"
docker stop -t 20 "$CONTAINER" >/dev/null
check "se detiene ordenadamente (código 0)" '[[ "$(docker inspect -f "{{.State.ExitCode}}" "$CONTAINER")" == 0 ]]'
check "al detenerse informa DISCONNECTED y borra el QR" '[[ "$(db_sql "SELECT status || '"'"'/'"'"' || (qr IS NULL) FROM whatsapp_connection_state")" == "DISCONNECTED/true" ]]'
docker start "$CONTAINER" >/dev/null
check "al reiniciar vuelve la señal de vida" 'wait_sql t 20 "$HEARTBEAT_FRESH"'
check "y vuelve a ofrecer un QR" 'wait_sql QR_PENDING 60 "SELECT status FROM whatsapp_connection_state"'
check "la cola de envíos sigue intacta tras el reinicio" '[[ "$(db_sql "SELECT status || '"'"'/'"'"' || attempts FROM outbound_messages")" == "PENDING/0" ]]'

echo
echo "Resultado: $PASS OK, $FAIL con error"
[[ "$FAIL" -eq 0 ]]
