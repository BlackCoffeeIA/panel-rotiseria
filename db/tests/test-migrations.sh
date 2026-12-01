#!/usr/bin/env bash
# Pruebas de integración de migraciones y permisos de base de datos.
# Usa una base SEPARADA (rotiseria_test) que se crea y se borra; nunca toca la de desarrollo.
# Requiere postgres en ejecución:  docker compose -f compose.yml -f compose.dev.yml up -d --wait
# Uso: db/tests/test-migrations.sh
set -euo pipefail

cd "$(dirname "$0")/../.."

TEST_DB="rotiseria_test"
DC=(docker compose --progress quiet -f compose.yml -f compose.dev.yml)
PASS=0
FAIL=0
TMP_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "$TMP_DIR"
  admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" >/dev/null 2>&1 || true
}
trap cleanup EXIT

ok()   { PASS=$((PASS + 1)); printf '  ✔ %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '  ✘ %s\n' "$1"; }

# SQL como dueño sobre la base "postgres" (crear/borrar la base de test).
admin_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "$1"' _ "$1"
}

# migrate.sh contra la base de test. Argumentos extra de `compose run` antes de "--".
migrate() {
  local extra=()
  while [[ $# -gt 0 && "$1" != "--" ]]; do extra+=("$1"); shift; done
  [[ "${1:-}" == "--" ]] && shift
  "${DC[@]}" run --rm -T -e PGDATABASE="$TEST_DB" "${extra[@]}" migrate "$@"
}

# SQL en la base de test como dueño (owner) o como rol de aplicación (app).
sql_as() {
  local who="$1" query="$2"
  local creds='PGUSER="$PGUSER" PGPASSWORD="$PGPASSWORD"'
  [[ "$who" == "app" ]] && creds='PGUSER="$APP_DB_USER" PGPASSWORD="$APP_DB_PASSWORD"'
  "${DC[@]}" run --rm -T -e PGDATABASE="$TEST_DB" --entrypoint sh migrate -c \
    "$creds psql -X -q -At -v ON_ERROR_STOP=1 -c \"\$1\"" _ "$query"
}

expect_ok() {
  local desc="$1" who="$2" query="$3"
  if sql_as "$who" "$query" >/dev/null 2>&1; then ok "$desc"; else fail "$desc"; fi
}

expect_error() {
  local desc="$1" who="$2" query="$3"
  if sql_as "$who" "$query" >/dev/null 2>&1; then fail "$desc"; else ok "$desc"; fi
}

echo "== Preparando base de test ($TEST_DB)"
admin_sql "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" >/dev/null
admin_sql "CREATE DATABASE $TEST_DB" >/dev/null

echo "== Aplicación de migraciones"
expected="$(ls db/migrations/*.sql | wc -l | tr -d ' ')"
latest="$(basename "$(ls db/migrations/*.sql | sort | tail -n1)" | cut -c1-4)"
out="$(migrate -- up 2>&1)" && ok "up desde cero termina sin errores" || { fail "up desde cero"; echo "$out"; }
count="$(sql_as owner "SELECT count(*) FROM schema_migrations")"
[[ "$count" == "$expected" ]] && ok "schema_migrations registra $expected migraciones" || fail "schema_migrations tiene $count (esperado $expected)"
version="$(sql_as owner "SELECT max(version) FROM schema_migrations")"
[[ "$version" == "$latest" ]] && ok "versión actual = $latest" || fail "versión actual $version (esperado $latest)"
out="$(migrate -- up 2>&1)"
[[ "$out" == *"Sin migraciones pendientes"* ]] && ok "segunda ejecución no aplica nada (idempotente)" || fail "segunda ejecución"
migrate -- verify >/dev/null 2>&1 && ok "verify OK" || fail "verify"

echo "== Permisos del rol de aplicación"
expect_ok    "app puede leer business_settings"          app "SELECT business_name FROM business_settings"
expect_ok    "app puede actualizar business_settings"    app "UPDATE business_settings SET prep_time_minutes = 30 WHERE id = 1"
expect_ok    "app puede leer schema_migrations"          app "SELECT max(version) FROM schema_migrations"
expect_error "app NO puede escribir schema_migrations"   app "INSERT INTO schema_migrations VALUES ('9999','x','x')"
expect_error "app NO puede crear tablas (sin DDL)"       app "CREATE TABLE hack (id int)"
expect_error "app NO puede borrar business_settings"     app "DELETE FROM business_settings"
expect_ok    "app puede agregar a audit_log"             app "INSERT INTO audit_log (action, entity_type) VALUES ('test', 'test')"
expect_error "app NO puede modificar audit_log"          app "UPDATE audit_log SET action = 'x'"
expect_error "app NO puede borrar audit_log"             app "DELETE FROM audit_log"
expect_ok    "app puede crear zonas de envío"            app "INSERT INTO delivery_zones (name, fee_cents, estimated_minutes) VALUES ('Test', 100000, 20)"
expect_error "app NO puede inventar métodos de pago"     app "INSERT INTO payment_methods (code, name) VALUES ('CRYPTO', 'Cripto')"
expect_error "app NO puede borrar zonas (se desactivan)" app "DELETE FROM delivery_zones"
expect_ok    "versiones de configuración arrancan en 1"  app "SELECT 1/(count(*) FILTER (WHERE version = 1 AND hours_version = 1))::int FROM business_settings"
expect_ok    "avisos: por defecto solo salió a reparto"  app "SELECT 1/(string_agg(code, ',' ORDER BY code) = 'ORDER_OUT_FOR_DELIVERY')::int FROM message_templates WHERE is_enabled AND code LIKE 'ORDER_%'"

expect_ok    "app puede crear usuarios"                  app "INSERT INTO users (username, display_name, password_hash, role) VALUES ('test_user', 'Test', '\$argon2id\$v=19\$x', 'KITCHEN')"
expect_error "app NO puede borrar usuarios"              app "DELETE FROM users"
expect_ok    "usuario borrado (baja lógica) libera el nombre" app "UPDATE users SET deleted_at = now(), is_active = false WHERE username = 'test_user'; INSERT INTO users (username, display_name, password_hash, role) VALUES ('test_user', 'Test 2', '\$argon2id\$v=19\$x', 'KITCHEN')"
expect_error "un usuario borrado no puede quedar activo" app "UPDATE users SET is_active = true WHERE deleted_at IS NOT NULL"
expect_ok    "app registra notificaciones"               app "INSERT INTO notifications (key, kind, tone, title, detail, href, occurred_at) VALUES ('t-1', 'NEW_ORDER', 'danger', 'T', '', '/pedidos', now())"
expect_error "la misma notificación no se duplica"       app "INSERT INTO notifications (key, kind, tone, title, detail, href, occurred_at) VALUES ('t-1', 'NEW_ORDER', 'danger', 'T', '', '/pedidos', now())"
expect_error "notificación con enlace externo rechazada" app "INSERT INTO notifications (key, kind, tone, title, detail, href, occurred_at) VALUES ('t-2', 'NEW_ORDER', 'danger', 'T', '', 'https://x.example', now())"
expect_ok    "app guarda el borrado por usuario"         app "INSERT INTO notification_clears (user_id, cleared_at) SELECT id, now() FROM users WHERE username = 'test_user' ON CONFLICT (user_id) DO UPDATE SET cleared_at = excluded.cleared_at"
expect_ok    "app borra un aviso de a uno por usuario"   app "INSERT INTO notification_dismissals (user_id, notification_id) SELECT u.id, n.id FROM users u, notifications n WHERE u.username = 'test_user' AND n.key = 't-1'"
expect_error "el mismo aviso no se borra dos veces"      app "INSERT INTO notification_dismissals (user_id, notification_id) SELECT u.id, n.id FROM users u, notifications n WHERE u.username = 'test_user' AND n.key = 't-1'"
expect_ok    "al eliminar el aviso se va su borrado"     app "DELETE FROM notifications WHERE key = 't-1'; SELECT 1/(count(*) = 0)::int FROM notification_dismissals"
expect_ok    "app puede gestionar sesiones"              app "DELETE FROM sessions WHERE expires_at < now()"

expect_error "app NO puede borrar productos (baja lógica)" app "DELETE FROM products"
expect_error "app NO puede borrar categorías"            app "DELETE FROM categories"
expect_ok    "app borra categorías (baja lógica) y reutiliza el nombre" app "INSERT INTO categories (name, slug) VALUES ('Tmp borrable', 'tmp-borrable'); UPDATE categories SET archived_at = now() WHERE slug = 'tmp-borrable'; INSERT INTO categories (name, slug) VALUES ('Tmp borrable', 'tmp-borrable')"
expect_error "dos categorías vigentes con el mismo nombre" app "INSERT INTO categories (name, slug) VALUES ('TMP BORRABLE', 'tmp-borrable-2')"
expect_error "app NO puede borrar clientes"              app "DELETE FROM customers"
expect_error "app NO puede modificar historial de precios" app "UPDATE price_history SET new_price_cents = 0"

expect_error "app NO puede borrar pedidos (se cancelan)" app "DELETE FROM orders"
expect_error "app NO puede modificar historial de estados" app "UPDATE order_status_history SET to_status = 'NEW'"
expect_error "app NO puede borrar historial de estados"  app "DELETE FROM order_status_history"
expect_error "app NO puede modificar cobros"             app "UPDATE order_payments SET amount_cents = 1"
expect_error "app NO puede borrar cobros"                app "DELETE FROM order_payments"
expect_error "app NO puede borrar eventos del outbox"    app "DELETE FROM outbox_events"
expect_ok    "app puede reemplazar ítems de un pedido"   app "DELETE FROM order_items WHERE false"

echo "== Reglas de datos"
expect_error "usuario con rol inexistente rechazado"     owner "INSERT INTO users (username, display_name, password_hash, role) VALUES ('rol_malo', 'X', '\$argon2id\$x', 'ROOT')"
expect_error "hash que no es argon2id rechazado"         owner "INSERT INTO users (username, display_name, password_hash, role) VALUES ('hash_malo', 'X', 'texto-plano', 'ADMIN')"
expect_error "username inválido rechazado"               owner "INSERT INTO users (username, display_name, password_hash, role) VALUES ('Con Espacios', 'X', '\$argon2id\$x', 'ADMIN')"
expect_error "precio negativo rechazado"                 owner "INSERT INTO products (category_id, name, base_price_cents) VALUES (1, 'Neg', -1)"
expect_error "teléfono que no es E.164 rechazado"        owner "INSERT INTO customers (full_name, phone_e164) VALUES ('X', '11 2345-6789')"
expect_error "nombre de imagen arbitrario rechazado"     owner "INSERT INTO products (category_id, name, base_price_cents, image_file) VALUES (1, 'Img', 1, '../../etc/passwd')"
expect_error "combo que se incluye a sí mismo rechazado" owner "WITH p AS (INSERT INTO products (category_id, product_type, name, base_price_cents) VALUES (1, 'COMBO', 'Autocombo', 1) RETURNING id) INSERT INTO product_combo_items (combo_product_id, item_product_id, quantity) SELECT id, id, 1 FROM p"
expect_error "dos direcciones principales rechazadas"    owner "WITH c AS (INSERT INTO customers (full_name, phone_e164) VALUES ('Dir', '+5491100009999') RETURNING id) INSERT INTO customer_addresses (customer_id, street, is_default) SELECT id, 'A', true FROM c UNION ALL SELECT id, 'B', true FROM c"
expect_error "id de sesión que no es SHA-256 rechazado"  owner "INSERT INTO sessions (id, user_id, expires_at, absolute_expires_at) SELECT 'token-en-claro', id, now(), now() FROM users LIMIT 1"
expect_error "business_settings admite una sola fila"    owner "INSERT INTO business_settings (id) VALUES (2)"
expect_error "costo de envío negativo rechazado"         owner "INSERT INTO delivery_zones (name, fee_cents, estimated_minutes) VALUES ('Neg', -1, 10)"
expect_error "zona duplicada (sin distinguir mayúsculas)" owner "INSERT INTO delivery_zones (name, fee_cents, estimated_minutes) VALUES ('TEST', 1, 10)"
expect_error "horario con apertura = cierre rechazado"   owner "INSERT INTO business_hours (day_of_week, opens_at, closes_at) VALUES (1, '18:00', '18:00')"
expect_error "día de semana fuera de rango rechazado"    owner "INSERT INTO business_hours (day_of_week, opens_at, closes_at) VALUES (7, '18:00', '23:00')"
# Pedido base válido (PICKUP) para probar las restricciones de pedidos.
ORDER_CUSTOMER="(SELECT id FROM customers WHERE phone_e164 = '+5491100009998')"
sql_as owner "INSERT INTO customers (full_name, phone_e164) VALUES ('Pedido', '+5491100009998')" >/dev/null
order_insert() { # $1 = columnas extra, $2 = valores extra
  echo "INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, payment_method_code, subtotal_cents, total_cents${1:-})
        VALUES ($ORDER_CUSTOMER, 'Pedido', '+5491100009998', 'PICKUP', 'CASH', 100, 100${2:-})"
}
expect_ok    "pedido PICKUP válido aceptado"               owner "$(order_insert)"
expect_error "total distinto de subtotal + envío rechazado" owner "$(order_insert ", delivery_fee_cents" ", 50")"
expect_ok    "DELIVERY sin zona permitido (zonas apagadas)" owner "INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, payment_method_code, subtotal_cents, delivery_fee_cents, total_cents, delivery_address) SELECT $ORDER_CUSTOMER, 'P', '+5491100009998', 'DELIVERY', 'CASH', 1, 5, 6, 'Calle 1'"
expect_error "DELIVERY sin dirección rechazado"          owner "INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, payment_method_code, subtotal_cents, total_cents) SELECT $ORDER_CUSTOMER, 'P', '+5491100009998', 'DELIVERY', 'CASH', 1, 1"
expect_error "PICKED_UP en un pedido DELIVERY rechazado"   owner "INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, status, payment_method_code, subtotal_cents, total_cents, delivery_address, delivery_zone_id) SELECT $ORDER_CUSTOMER, 'P', '+5491100009998', 'DELIVERY', 'PICKED_UP', 'CASH', 1, 1, 'Calle 1', id FROM delivery_zones LIMIT 1"
expect_error "OUT_FOR_DELIVERY en un pedido PICKUP rechazado" owner "$(order_insert ", status" ", 'OUT_FOR_DELIVERY'")"
expect_error "DELIVERY sin dirección ni zona rechazado"    owner "INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, payment_method_code, subtotal_cents, total_cents) VALUES ($ORDER_CUSTOMER, 'P', '+5491100009998', 'DELIVERY', 'CASH', 1, 1)"
expect_error "cancelado sin motivo rechazado"              owner "$(order_insert ", status" ", 'CANCELLED'")"
expect_error "PAID sin cobro suficiente rechazado"         owner "$(order_insert ", payment_status" ", 'PAID'")"
expect_error "ítem con total de línea incorrecto rechazado" owner "WITH p AS (INSERT INTO products (category_id, name, base_price_cents) VALUES (1, 'Ítem test', 100) RETURNING id) INSERT INTO order_items (order_id, product_id, product_type, product_name, quantity, unit_price_cents, line_total_cents) SELECT (SELECT max(id) FROM orders), id, 'SIMPLE', 'X', 2, 100, 100 FROM p"
first_number="$(sql_as owner "SELECT min(number) FROM orders")"
[[ "$first_number" == "1001" ]] && ok "número visible de pedido empieza en 1001" || fail "primer número de pedido: '$first_number' (esperado 1001)"
expect_ok    "evento de outbox aceptado"                   owner "INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, idempotency_key) VALUES ('order.created', 'order', 1, 'test:1')"
expect_error "evento de outbox duplicado rechazado (idempotencia)" owner "INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, idempotency_key) VALUES ('order.created', 'order', 1, 'test:1')"
CONV="(SELECT id FROM conversations WHERE wa_jid = '5491100009998@s.whatsapp.net')"
expect_ok    "conversación por JID aceptada"               owner "INSERT INTO conversations (wa_jid, phone_e164) VALUES ('5491100009998@s.whatsapp.net', '+5491100009998')"
expect_ok    "conversación @lid sin número aceptada"       owner "INSERT INTO conversations (wa_jid) VALUES ('123456789012345@lid')"
expect_error "JID de grupo rechazado"                      owner "INSERT INTO conversations (wa_jid) VALUES ('1203630@g.us')"
expect_error "conversación duplicada por JID rechazada"    owner "INSERT INTO conversations (wa_jid) VALUES ('5491100009998@s.whatsapp.net')"
expect_ok    "mensaje entrante aceptado"                   owner "INSERT INTO messages (conversation_id, external_id, direction, body, source) VALUES ($CONV, 'WAID-1', 'IN', 'hola', 'CUSTOMER')"
expect_error "entrante repetido (mismo external_id) rechazado" owner "INSERT INTO messages (conversation_id, external_id, direction, body, source) VALUES ($CONV, 'WAID-1', 'IN', 'hola', 'CUSTOMER')"
expect_error "entrante con estado de envío rechazado"      owner "INSERT INTO messages (conversation_id, direction, body, source, send_status) VALUES ($CONV, 'IN', 'x', 'CUSTOMER', 'SENT')"
expect_error "saliente sin estado de envío rechazado"      owner "INSERT INTO messages (conversation_id, direction, body, source) VALUES ($CONV, 'OUT', 'x', 'PANEL')"
expect_error "whatsapp_connection_state admite una sola fila" owner "INSERT INTO whatsapp_connection_state (id) VALUES (2)"
expect_error "QR guardado fuera de QR_PENDING rechazado"   owner "UPDATE whatsapp_connection_state SET status = 'CONNECTED', qr = 'x'"
expect_error "app NO puede borrar mensajes"                app "DELETE FROM messages"
expect_error "app NO puede borrar conversaciones"          app "DELETE FROM conversations"
expect_error "app NO puede borrar la cola de envíos"       app "DELETE FROM outbound_messages"
expect_error "app NO puede crear filas de estado de WhatsApp" app "INSERT INTO whatsapp_connection_state (id) VALUES (1)"
expect_ok    "app puede actualizar el estado de WhatsApp"  app "UPDATE whatsapp_connection_state SET bot_heartbeat_at = now()"

echo "== IA (0009)"
expect_error "ai_settings admite una sola fila"            owner "INSERT INTO ai_settings (id) VALUES (2)"
expect_error "límite diario negativo rechazado"            owner "UPDATE ai_settings SET daily_budget_micros = -1"
expect_ok    "IA apagada por defecto"                      owner "SELECT 1 FROM ai_settings WHERE NOT enabled AND daily_budget_micros = 1000000 HAVING count(*) = 1"
expect_ok    "cola de envíos acepta respuestas de la IA"   owner "WITH m AS (INSERT INTO messages (conversation_id, direction, body, send_status, source) VALUES ($CONV, 'OUT', 'x', 'PENDING', 'BOT') RETURNING id) INSERT INTO outbound_messages (idempotency_key, message_id, conversation_id, to_jid, body, kind) SELECT 'ai-test', id, $CONV, '5491100000000@s.whatsapp.net', 'x', 'AI' FROM m"
expect_error "tipo de envío desconocido rechazado"         owner "UPDATE outbound_messages SET kind = 'OTRO' WHERE idempotency_key = 'ai-test'"
expect_ok    "registro de ejecución de la IA"              owner "INSERT INTO ai_runs (conversation_id, kind, model, outcome) VALUES ($CONV, 'REPLY', 'modelo-test', 'REPLIED')"
expect_error "resultado de IA desconocido rechazado"       owner "INSERT INTO ai_runs (conversation_id, kind, model, outcome) VALUES ($CONV, 'REPLY', 'm', 'OTRO')"
expect_error "cotización ORDERED sin pedido rechazada"     owner "INSERT INTO ai_quotes (conversation_id, order_input, total_cents, summary, status, expires_at) VALUES ($CONV, '{}', 0, 'x', 'ORDERED', now())"
expect_error "app NO puede modificar el registro de la IA" app "UPDATE ai_runs SET cost_micros = 0"
expect_error "app NO puede borrar el registro de la IA"    app "DELETE FROM ai_runs"
expect_error "app NO puede borrar cotizaciones"            app "DELETE FROM ai_quotes"
expect_error "app NO puede crear filas de ajustes de IA"   app "INSERT INTO ai_settings (id) VALUES (1)"
expect_ok    "app puede actualizar los ajustes de IA"      app "UPDATE ai_settings SET bot_reported_at = now()"
expect_ok    "conversación marcada para atención humana"   app "UPDATE conversations SET needs_human = true, needs_human_reason = 'test', needs_human_at = now() WHERE id = $CONV"

before="$(sql_as owner "SELECT updated_at FROM business_settings")"
sql_as owner "UPDATE business_settings SET phone = '1' WHERE id = 1" >/dev/null
after="$(sql_as owner "SELECT updated_at FROM business_settings")"
[[ "$before" != "$after" ]] && ok "trigger set_updated_at actualiza updated_at" || fail "trigger set_updated_at"

echo "== Detección de migraciones alteradas"
cp db/migrations/*.sql "$TMP_DIR/"
echo "-- cambio no permitido" >> "$TMP_DIR/0001_core_base.sql"
chmod -R a+rX "$TMP_DIR"
out="$(migrate -v "$TMP_DIR:/tmp/mig:ro" -e MIGRATIONS_DIR=/tmp/mig -- status 2>&1 || true)"
[[ "$out" == *"ALTERADA"*"0001_core_base.sql"* ]] && ok "status marca la migración alterada" || fail "status no detectó la alteración"
if migrate -v "$TMP_DIR:/tmp/mig:ro" -e MIGRATIONS_DIR=/tmp/mig -- up >/dev/null 2>&1; then
  fail "up debería fallar con una migración alterada"
else
  ok "up falla con una migración alterada"
fi

echo "== Seeds"
if migrate -e APP_ENV=production -- seed >/dev/null 2>&1; then
  fail "seed debería rechazarse con APP_ENV=production"
else
  ok "seed rechazado fuera de development"
fi
outbox_before="$(sql_as owner "SELECT count(*) FROM outbox_events")"
migrate -e APP_ENV=development -- seed >/dev/null 2>&1 && ok "seed DEMO se carga en development" || fail "seed en development"
migrate -e APP_ENV=development -- seed >/dev/null 2>&1 && ok "seed DEMO es re-ejecutable" || fail "seed re-ejecutable"
zones="$(sql_as owner "SELECT count(*) FROM delivery_zones WHERE name LIKE '[DEMO]%'")"
[[ "$zones" == "4" ]] && ok "seed no duplica zonas demo (4)" || fail "zonas demo: $zones (esperado 4)"
orders="$(sql_as owner "SELECT count(*) FROM orders WHERE customer_name LIKE '[DEMO]%'")"
again="$(sql_as owner "SELECT count(*) FROM conversations WHERE profile_name LIKE '[DEMO]%'")"
[[ "$orders" -gt 300 && "$again" == "3" ]] && ok "seed carga pedidos (${orders}) y 3 chats demo sin duplicar" || fail "pedidos demo: $orders, chats: $again"
bad="$(sql_as owner "SELECT count(*) FROM orders o WHERE o.customer_name LIKE '[DEMO]%' AND (o.subtotal_cents <> (SELECT coalesce(sum(line_total_cents), 0) FROM order_items i WHERE i.order_id = o.id)
                     OR (o.status <> 'NEW' AND NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id AND h.to_status = o.status)))")"
[[ "$bad" == "0" ]] && ok "pedidos demo coherentes (subtotal = ítems, historial hasta el estado actual)" || fail "pedidos demo incoherentes: $bad"
outbox="$(sql_as owner "SELECT count(*) FROM outbox_events")"
[[ "$outbox" == "$outbox_before" ]] && ok "seed no genera eventos de outbox (no manda WhatsApp)" || fail "el seed agregó $((outbox - outbox_before)) eventos al outbox"

echo
echo "Resultado: $PASS OK, $FAIL con error"
[[ "$FAIL" -eq 0 ]]
