#!/usr/bin/env bash
# Smoke test HTTP de punta a punta del panel usando la IMAGEN DE PRODUCCIÓN (rotiseria-panel:prod).
# Crea una base aparte (rotiseria_e2e_test), usuarios temporales de los 3 roles con contraseñas
# aleatorias, levanta el panel en 127.0.0.1:3005 y verifica login, roles, redirecciones y seguridad.
# Todo se borra al terminar. No toca la base ni el panel de desarrollo.
# Requiere: postgres/redis en ejecución e imágenes construidas (prod y dev).
set -euo pipefail

cd "$(dirname "$0")/.."

DB="rotiseria_e2e_test"
PORT=3005
BASE="http://localhost:${PORT}"
CONTAINER="lc-panel-e2e"
# Mismo nombre de proyecto que usa docker compose: variable de entorno, si no la del .env, si no el de compose.yml.
PROJECT="${COMPOSE_PROJECT_NAME:-$(grep -E '^COMPOSE_PROJECT_NAME=' .env 2>/dev/null | tail -n1 | cut -d= -f2- || true)}"
NETWORK="${PROJECT:-rotiseria-panel}_backend"
DC=(docker compose --progress quiet -f compose.yml -f compose.dev.yml)
JAR_DIR="$(mktemp -d)"
PASS=0
FAIL=0

env_value() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2-; }

admin_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres \
    sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "$1"' _ "$1"
}

# SQL como dueño sobre la base de e2e (solo para preparar datos que en producción escribe el bot).
db_sql() {
  "${DC[@]}" exec -T -e PGOPTIONS='-c client_min_messages=warning' postgres \
    sh -c 'psql -X -q -t -A -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -c "$2"' _ "$DB" "$1"
}

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  admin_sql "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null 2>&1 || true
  rm -rf "$JAR_DIR"
}
trap cleanup EXIT

ok()   { PASS=$((PASS + 1)); printf '  ✔ %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '  ✘ %s\n' "$1"; }
check() { if eval "$2"; then ok "$1"; else fail "$1"; fi; }

# curl con cookie jar por rol. Devuelve "status|location".
req() {
  local jar="$1" method="$2" path="$3"; shift 3
  curl -s -o "$JAR_DIR/body" -w '%{http_code}|%{redirect_url}' -X "$method" \
    -b "$JAR_DIR/$jar" -c "$JAR_DIR/$jar" "$@" "$BASE$path"
}
body() { cat "$JAR_DIR/body"; }
# Primer valor numérico de una propiedad JSON del último cuerpo ("version", "id"…).
json_number() { grep -o "\"$1\":[0-9]*" "$JAR_DIR/body" | head -n1 | cut -d: -f2; }
json_post() { local jar="$1" path="$2" data="$3"; shift 3; req "$jar" POST "$path" -H "Origin: $BASE" -H 'Content-Type: application/json' --data "$data" "$@"; }
# Transición en segundo plano con cuerpo propio (para pedidos simultáneos). Escribe "status cuerpo" en $4.
transition_bg() {
  local jar="$1" id="$2" data="$3" out="$4"
  curl -s -o "$out.body" -w '%{http_code}' -X POST -b "$JAR_DIR/$jar" -H "Origin: $BASE" -H 'Content-Type: application/json' \
    --data "$data" "$BASE/api/orders/$id/transitions" > "$out.status"
}

login() {
  local jar="$1" user="$2" password="$3"
  req "$jar" POST /api/auth/login -H "Origin: $BASE" -H 'Content-Type: application/json' \
    --data "{\"username\":\"$user\",\"password\":\"$password\"}"
}

create_user() {
  local username="$1" role="$2" password="$3"
  printf '%s\n%s\n' "$password" "$password" | "${DC[@]}" run --rm -T -e PGDATABASE="$DB" panel \
    npx tsx scripts/create-user.ts --username "$username" --name "E2E $role" --role "$role" >/dev/null
}

echo "== Preparando base $DB y usuarios temporales"
admin_sql "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null
admin_sql "CREATE DATABASE $DB" >/dev/null
"${DC[@]}" run --rm -T -e PGDATABASE="$DB" migrate up >/dev/null
BOT_TOKEN="$(openssl rand -hex 24)"
ADMIN_PW="$(openssl rand -hex 12)"; ATT_PW="$(openssl rand -hex 12)"; KIT_PW="$(openssl rand -hex 12)"; KIT2_PW="$(openssl rand -hex 12)"
create_user e2e_admin ADMIN "$ADMIN_PW"
create_user e2e_atencion ATTENTION "$ATT_PW"
create_user e2e_cocina KITCHEN "$KIT_PW"
create_user e2e_cocina2 KITCHEN "$KIT2_PW"

echo "== Levantando imagen de producción en $BASE"
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" --network "$NETWORK" -p "127.0.0.1:${PORT}:3000" \
  -e PGHOST=postgres -e PGPORT=5432 -e PGDATABASE="$DB" \
  -e PGUSER="$(env_value APP_DB_USER)" -e PGPASSWORD="$(env_value APP_DB_PASSWORD)" \
  -e REDIS_HOST=redis -e REDIS_PORT=6379 -e REDIS_DB=14 -e REDIS_PASSWORD="$(env_value REDIS_PASSWORD)" \
  -e PANEL_ORIGIN="$BASE" -e TZ=America/Argentina/Buenos_Aires -e BOT_INTERNAL_TOKEN="$BOT_TOKEN" \
  rotiseria-panel:prod >/dev/null
for _ in $(seq 1 30); do curl -sf "$BASE/api/health" >/dev/null && break; sleep 1; done
docker exec "$CONTAINER" node -e "require('node:net')" >/dev/null 2>&1 || true

echo "== Salud y seguridad"
r="$(req anon GET /api/health)"; check "GET /api/health → 200 status ok" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"status\":\"ok\""* ]]'
check "contenedor corre sin root (usuario node)" '[[ "$(docker exec "$CONTAINER" whoami)" == node ]]'
headers="$(curl -sI "$BASE/login" | tr -d '\r' | tr '[:upper:]' '[:lower:]')"
check "header X-Frame-Options: DENY"            '[[ "$headers" == *"x-frame-options: deny"* ]]'
check "header X-Content-Type-Options: nosniff"  '[[ "$headers" == *"x-content-type-options: nosniff"* ]]'
check "sin header X-Powered-By"                 '[[ "$headers" != *"x-powered-by"* ]]'
check "header Content-Security-Policy sin eval ni orígenes externos" \
  '[[ "$headers" == *"content-security-policy: default-src '"'"'self'"'"'"* && "$headers" != *"unsafe-eval"* && "$headers" == *"frame-ancestors '"'"'none'"'"'"* ]]'

echo "== Sin sesión"
r="$(req anon GET /pedidos)"; check "/pedidos sin sesión → redirige a /login?next=/pedidos" '[[ "${r%%|*}" == 307 && "${r#*|}" == *"/login?next=%2Fpedidos" ]]'
r="$(req anon GET /login)"; check "/login → 200 con formulario y logo genérico" '[[ "${r%%|*}" == 200 && "$(body)" == *"Iniciar sesión"* && "$(body)" == *"logo-default.svg"* ]]'
check "formulario de login usa POST (credenciales nunca en la URL)" '[[ "$(body)" == *'"'"'method="post"'"'"'* ]]'
r="$(req anon GET /api/auth/me)"; check "/api/auth/me sin sesión → 401 JSON" '[[ "${r%%|*}" == 401 && "$(body)" == *"UNAUTHENTICATED"* ]]'
r="$(req anon GET /branding/logo-default.svg)"; check "logo genérico servido (200)" '[[ "${r%%|*}" == 200 ]]'

echo "== Login"
r="$(req anon POST /api/auth/login -H 'Origin: https://evil.com' -H 'Content-Type: application/json' --data '{"username":"e2e_admin","password":"x"}')"
check "login con Origin ajeno → 403 ORIGIN_MISMATCH" '[[ "${r%%|*}" == 403 && "$(body)" == *"ORIGIN_MISMATCH"* ]]'
r="$(login anon e2e_admin contrasena-incorrecta)"; check "contraseña incorrecta → 401" '[[ "${r%%|*}" == 401 && "$(body)" == *"INVALID_CREDENTIALS"* ]]'
cookie_line="$(curl -s -D - -o /dev/null -X POST -H "Origin: $BASE" -H 'Content-Type: application/json' \
  --data "{\"username\":\"e2e_admin\",\"password\":\"$ADMIN_PW\"}" "$BASE/api/auth/login" | grep -i '^set-cookie')"
check "cookie de sesión HttpOnly + SameSite=Lax" '[[ "$cookie_line" == *"lc_session="* && "${cookie_line,,}" == *httponly* && "${cookie_line,,}" == *"samesite=lax"* ]]'

echo "== ADMIN"
r="$(login admin e2e_admin "$ADMIN_PW")"; check "login ADMIN → 200, destino /pedidos" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"redirectTo\":\"/pedidos\""* ]]'
r="$(req admin GET /pedidos)"; check "ADMIN ve Pedidos" '[[ "${r%%|*}" == 200 && "$(body)" == *"Panel de pedidos"* ]]'
# El menú es un panel que se abre con "Menú": las secciones llegan en los datos de la página, no como HTML armado.
menu_ok=true; for label in Pedidos Chats Cocina Productos Clientes Historial Reportes Configuración; do [[ "$(body)" == *"\\\"label\\\":\\\"$label\\\""* ]] || menu_ok=false; done
check "ADMIN ve las 8 secciones del menú" '$menu_ok'
r="$(req admin GET /configuracion)"; check "ADMIN ve Configuración con datos de la base" '[[ "${r%%|*}" == 200 && "$(body)" == *"Información del negocio"* && "$(body)" == *"Mercado Pago"* ]]'
r="$(req admin GET /reportes)"; check "ADMIN ve Reportes" '[[ "${r%%|*}" == 200 ]]'
r="$(req admin GET /productos)"; check "ADMIN ve Productos con botón Nuevo producto" '[[ "${r%%|*}" == 200 && "$(body)" == *"Nuevo producto"* && "$(body)" == *"Pizzas"* ]]'
r="$(req admin POST /api/products -H "Origin: $BASE" -H 'Content-Type: application/json' --data '{"categoryId":1,"name":"Pizza E2E","basePriceCents":850000,"variants":[{"name":"Grande","priceCents":1100000}]}')"
check "ADMIN crea un producto por API → 201" '[[ "${r%%|*}" == 201 ]]'
r="$(req admin GET /productos)"; check "el producto aparece en la grilla con precio desde su tamaño" '[[ "$(body)" == *"Pizza E2E"* && "$(body)" == *"11.000"* ]]'
r="$(req admin POST /api/customers -H "Origin: $BASE" -H 'Content-Type: application/json' --data '{"fullName":"Cliente E2E","phone":"11 5555-0101"}')"
check "ADMIN crea un cliente por API → 201" '[[ "${r%%|*}" == 201 ]]'
CUSTOMER_ID="$(json_number id)"
r="$(req admin GET /clientes)"; check "el cliente aparece en la tabla con teléfono formateado" '[[ "${r%%|*}" == 200 && "$(body)" == *"Cliente E2E"* && "$(body)" == *"11 5555-0101"* ]]'
# Logo: escribe en uploads/branding dentro de la imagen de producción y lo sirve por su ruta pública.
printf '\x89PNG\r\n\x1a\n%s' "$(head -c 64 /dev/zero | tr '\0' 'x')" > "$JAR_DIR/logo.png"
r="$(req admin POST /api/settings/logo -H "Origin: $BASE" -F "image=@$JAR_DIR/logo.png;type=image/png")"
logo_file="$(grep -o '"logoFile":"[^"]*"' "$JAR_DIR/body" | cut -d'"' -f4)"
check "ADMIN sube el logo → 201" '[[ "${r%%|*}" == 201 && "$logo_file" =~ ^[a-f0-9]{32}\.png$ ]]'
r="$(req anon GET "/api/branding/logo/$logo_file")"; check "el logo nuevo se sirve (200 image/png)" '[[ "${r%%|*}" == 200 ]]'
r="$(req anon GET /login)"; check "el login muestra el logo subido" '[[ "$(body)" == *"/api/branding/logo/$logo_file"* ]]'
r="$(req admin DELETE /api/settings/logo -H "Origin: $BASE")"; check "quitar el logo vuelve al genérico" '[[ "${r%%|*}" == 200 ]]'
r="$(req admin GET /api/auth/me)"; check "/api/auth/me → ADMIN" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"role\":\"ADMIN\""* ]]'

echo "== ATTENTION"
login att e2e_atencion "$ATT_PW" >/dev/null
r="$(req att GET /chats)"; check "ATTENTION ve Chats" '[[ "${r%%|*}" == 200 ]]'
r="$(req att GET /productos)"; check "ATTENTION ve Productos con Nuevo producto" '[[ "${r%%|*}" == 200 && "$(body)" == *"Pizza E2E"* && "$(body)" == *"Nuevo producto"* ]]'
r="$(req att POST /api/products -H "Origin: $BASE" -H 'Content-Type: application/json' --data '{"categoryId":1,"name":"Producto Atención","basePriceCents":1}')"
check "ATTENTION puede crear productos → 201" '[[ "${r%%|*}" == 201 ]]'
r="$(req att GET /clientes)"; check "ATTENTION ve Clientes con botón Nuevo cliente" '[[ "${r%%|*}" == 200 && "$(body)" == *"Nuevo cliente"* ]]'
r="$(req att GET /configuracion)"; check "ATTENTION ve Configuración" '[[ "${r%%|*}" == 200 && "$(body)" == *"Información del negocio"* ]]'
r="$(req att GET /reportes)"; check "ATTENTION ve Reportes" '[[ "${r%%|*}" == 200 ]]'
req att GET /pedidos >/dev/null
check "menú de ATTENTION con las 8 secciones" '[[ "$(body)" == *"\\\"href\\\":\\\"/reportes\\\""* && "$(body)" == *"\\\"href\\\":\\\"/configuracion\\\""* ]]'

echo "== KITCHEN"
r="$(login kit e2e_cocina "$KIT_PW")"; check "login KITCHEN → destino /cocina" '[[ "$(body)" == *"\"redirectTo\":\"/cocina\""* ]]'
r="$(req kit GET /cocina)"; check "KITCHEN ve el tablero de 4 columnas" '[[ "${r%%|*}" == 200 && "$(body)" == *"Nuevos"* && "$(body)" == *"En preparación"* && "$(body)" == *"Listos"* && "$(body)" == *"En delivery"* ]]'
check "menú de KITCHEN solo con Cocina" '[[ "$(body)" == *"\\\"href\\\":\\\"/cocina\\\""* && "$(body)" != *"\\\"href\\\":\\\"/pedidos\\\""* && "$(body)" != *"\\\"href\\\":\\\"/chats\\\""* ]]'
for path in /pedidos /chats /productos /clientes /historial /configuracion /reportes; do
  r="$(req kit GET "$path")"; check "KITCHEN en $path → redirige a /cocina" '[[ "${r%%|*}" == 307 && "${r#*|}" == *"/cocina" ]]'
done
r="$(req kit GET /)"; check "KITCHEN en / → /cocina" '[[ "${r%%|*}" == 307 && "${r#*|}" == *"/cocina" ]]'

r="$(req kit GET /api/customers)"; check "KITCHEN no accede a la API de clientes → 403" '[[ "${r%%|*}" == 403 ]]'

echo "== Pedidos y cocina"
login kit2 e2e_cocina2 "$KIT2_PW" >/dev/null
r="$(json_post admin /api/products '{"categoryId":1,"name":"Fainá E2E","basePriceCents":100000}')"; PRODUCT_ID="$(json_number id)"
check "producto simple para pedidos creado" '[[ "${r%%|*}" == 201 && -n "$PRODUCT_ID" ]]'
ORDER_BODY="{\"customerId\":$CUSTOMER_ID,\"deliveryType\":\"PICKUP\",\"paymentMethod\":\"CASH\",\"confirm\":true,\"items\":[{\"productId\":$PRODUCT_ID,\"quantity\":2,\"unitPriceCents\":1}]}"
r="$(json_post att /api/orders "$ORDER_BODY")"; ORDER_ID="$(json_number id)"; ORDER_NUMBER="$(json_number number)"
check "ATTENTION crea y confirma un pedido → 201 CONFIRMED" '[[ "${r%%|*}" == 201 && "$(body)" == *"\"status\":\"CONFIRMED\""* ]]'
r="$(req att GET "/api/orders/$ORDER_ID")"
check "el total lo calcula el servidor (ignora el precio enviado)" '[[ "$(body)" == *"\"totalCents\":200000"* ]]'
r="$(json_post kit /api/orders "$ORDER_BODY")"; check "KITCHEN no puede crear pedidos → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req kit GET /api/orders)"; check "KITCHEN no ve el listado completo de pedidos → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req kit GET /api/kitchen/board)"
check "KITCHEN ve el pedido en el tablero con nombre de pila" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"number\":$ORDER_NUMBER"* && "$(body)" == *"\"customerFirstName\":\"Cliente\""* ]]'
check "tablero de KITCHEN sin teléfono, importes ni pago" '[[ "$(body)" != *"+54911"* && "$(body)" != *"totalCents"* && "$(body)" != *"paymentStatus"* ]]'
etag="$(curl -s -D - -o /dev/null -b "$JAR_DIR/kit" "$BASE/api/kitchen/board" | tr -d '\r' | grep -i '^etag:' | cut -d' ' -f2-)"
status_304="$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR_DIR/kit" -H "If-None-Match: $etag" "$BASE/api/kitchen/board")"
check "polling con ETag: sin cambios → 304" '[[ -n "$etag" && "$status_304" == 304 ]]'
r="$(req kit GET "/api/orders/$ORDER_ID")"; check "KITCHEN no ve el detalle completo del pedido → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req att GET "/api/orders/$ORDER_ID")"; VERSION="$(json_number version)"
transition_bg kit "$ORDER_ID" "{\"to\":\"PREPARING\",\"version\":$VERSION,\"origin\":\"KITCHEN\"}" "$JAR_DIR/a" &
transition_bg kit2 "$ORDER_ID" "{\"to\":\"PREPARING\",\"version\":$VERSION,\"origin\":\"KITCHEN\"}" "$JAR_DIR/b" &
wait
changed="$(cat "$JAR_DIR/a.body" "$JAR_DIR/b.body" | grep -o '"changed":[a-z]*' | sort | tr '\n' ' ')"
check "dos tablets, mismo movimiento a la vez → ambas 200, un solo cambio" '[[ "$(cat "$JAR_DIR/a.status")$(cat "$JAR_DIR/b.status")" == 200200 && "$changed" == "\"changed\":false \"changed\":true " ]]'
r="$(req att GET "/api/orders/$ORDER_ID")"; VERSION="$(json_number version)"
check "historial sin duplicados (NEW, CONFIRMED, PREPARING)" '[[ "$(body | grep -o "\"toStatus\"" | wc -l)" == 3 ]]'
transition_bg kit "$ORDER_ID" "{\"to\":\"READY\",\"version\":$VERSION}" "$JAR_DIR/a" &
transition_bg admin "$ORDER_ID" "{\"to\":\"CANCELLED\",\"version\":$VERSION,\"reason\":\"E2E\"}" "$JAR_DIR/b" &
wait
statuses="$(printf '%s\n%s\n' "$(cat "$JAR_DIR/a.status")" "$(cat "$JAR_DIR/b.status")" | sort | tr '\n' ' ')"
check "dos sesiones, movimientos distintos con la misma versión → 200 y 409" '[[ "$statuses" == "200 409 " ]]'
check "el 409 informa VERSION_CONFLICT y el estado actual" '[[ "$(cat "$JAR_DIR/a.body" "$JAR_DIR/b.body")" == *"VERSION_CONFLICT"*"currentStatus"* || "$(cat "$JAR_DIR/b.body" "$JAR_DIR/a.body")" == *"VERSION_CONFLICT"*"currentStatus"* ]]'
r="$(json_post att /api/orders "$ORDER_BODY")"; ORDER2="$(json_number id)"
r="$(req att GET "/api/orders/$ORDER2")"; VERSION="$(json_number version)"
r="$(json_post kit "/api/orders/$ORDER2/transitions" "{\"to\":\"CANCELLED\",\"version\":$VERSION,\"reason\":\"x\"}")"
check "KITCHEN no puede cancelar → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(json_post kit "/api/orders/$ORDER2/transitions" "{\"to\":\"READY\",\"version\":$VERSION}")"
check "salto de estado (CONFIRMED → READY) → 422 INVALID_TRANSITION" '[[ "${r%%|*}" == 422 && "$(body)" == *"INVALID_TRANSITION"* ]]'
r="$(curl -s -o /dev/null -w '%{http_code}' -X POST -b "$JAR_DIR/kit" -H 'Origin: https://evil.com' -H 'Content-Type: application/json' --data "{\"to\":\"PREPARING\",\"version\":$VERSION}" "$BASE/api/orders/$ORDER2/transitions")"
check "transición con Origin ajeno → 403" '[[ "$r" == 403 ]]'
r="$(json_post kit "/api/orders/$ORDER2/payments" '{"amountCents":1000,"paymentMethod":"CASH"}')"; check "KITCHEN no registra cobros → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(json_post att "/api/orders/$ORDER2/payments" '{"amountCents":200000,"paymentMethod":"CASH"}')"
check "ATTENTION registra el cobro total → PAID" '[[ "${r%%|*}" == 201 && "$(body)" == *"\"paymentStatus\":\"PAID\""* ]]'
r="$(req att GET "/api/customers/$CUSTOMER_ID/orders")"; check "historial de pedidos del cliente" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"number\":$ORDER_NUMBER"* ]]'
r="$(req att GET /pedidos)"; check "ATTENTION ve Pedidos con botón Nuevo pedido" '[[ "${r%%|*}" == 200 && "$(body)" == *"Panel de pedidos"* && "$(body)" == *"Nuevo pedido"* ]]'
r="$(req kit GET /cocina)"; check "KITCHEN ve Cocina" '[[ "${r%%|*}" == 200 ]]'

echo "== Historial"
r="$(req admin GET /historial)"
check "ADMIN ve el Historial con los pedidos de hoy" '[[ "${r%%|*}" == 200 && "$(body)" == *"Cliente E2E"* && "$(body)" == *"Fainá E2E"* && "$(body)" == *"Importe sin cancelados"* ]]'
r="$(req att GET "/historial?status=FINISHED&q=nadie-se-llama-asi")"; check "ATTENTION filtra el Historial (sin resultados → estado vacío)" '[[ "${r%%|*}" == 200 && "$(body)" == *"Sin pedidos"* ]]'
r="$(req att GET "/historial?view=changes&change=CREATED")"
check "auditoría de cambios de estado con quién lo hizo" '[[ "${r%%|*}" == 200 && "$(body)" == *"Pedido creado"* && "$(body)" == *"E2E ATTENTION"* ]]'
r="$(req att GET "/historial?from=ayer&to=2026-02-30&page=-3&status=x&actor=1%20OR%201=1")"; check "Historial con filtros inválidos en la URL → 200 (se ignoran)" '[[ "${r%%|*}" == 200 ]]'

echo "== Reportes"
r="$(req admin GET /reportes)"
check "ADMIN ve Reportes con indicadores y productos reales" '[[ "${r%%|*}" == 200 && "$(body)" == *"Ventas totales"* && "$(body)" == *"Productos más vendidos"* && "$(body)" == *"Fainá E2E"* ]]'
check "Reportes: descarga marcada como Próximamente" '[[ "$(body)" == *"Descargar reporte"* && "$(body)" == *"Próximamente"* ]]'
r="$(req att GET "/reportes?from=2001-01-01&to=2001-01-31")"; check "ATTENTION: período sin pedidos → estado vacío (sin datos inventados)" '[[ "${r%%|*}" == 200 && "$(body)" == *"Sin pedidos en este período"* ]]'
r="$(req att GET "/reportes?from=x&to=2026-02-30")"; check "Reportes con fechas inválidas en la URL → 200 (se ignoran)" '[[ "${r%%|*}" == 200 ]]'

echo "== Chats y WhatsApp (sin bot: el entrante se simula como lo guardaría el bot)"
db_sql "WITH c AS (
          INSERT INTO conversations (wa_jid, phone_e164, profile_name, customer_id, unread_count, last_message_at, last_message_preview, last_message_direction)
          VALUES ('5491155550101@s.whatsapp.net', '+5491155550101', 'Perfil WA', $CUSTOMER_ID, 1, now(), 'Hola, quiero una pizza', 'IN') RETURNING id)
        INSERT INTO messages (conversation_id, external_id, direction, body, source)
        SELECT id, 'E2E-IN-1', 'IN', 'Hola, quiero una pizza', 'CUSTOMER' FROM c" >/dev/null
r="$(req att GET /api/conversations)"; CONV_ID="$(json_number id)"
check "ATTENTION ve la bandeja con el contacto y 1 no leído" '[[ "${r%%|*}" == 200 && "$(body)" == *"Perfil WA"* && "$(body)" == *"\"unreadCount\":1"* ]]'
r="$(req att GET "/api/conversations/$CONV_ID")"; check "detalle con el mensaje entrante" '[[ "${r%%|*}" == 200 && "$(body)" == *"Hola, quiero una pizza"* ]]'
r="$(req att GET "/api/customers/$CUSTOMER_ID")"; check "la ficha del cliente enlaza a su chat" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"conversationId\":$CONV_ID"* ]]'
r="$(req kit GET /api/conversations)"; check "KITCHEN no accede a chats → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req kit GET /api/whatsapp/status)"; check "KITCHEN no ve el estado de WhatsApp → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(json_post att "/api/conversations/$CONV_ID/messages" '{"body":"Hola! Ya te tomamos el pedido"}')"
check "enviar sin Idempotency-Key → 400" '[[ "${r%%|*}" == 400 ]]'
KEY="e2e-$(openssl rand -hex 8)"
r="$(json_post att "/api/conversations/$CONV_ID/messages" '{"body":"Hola! Ya te tomamos el pedido"}' -H "Idempotency-Key: $KEY")"
check "enviar → 201 (queda en cola)" '[[ "${r%%|*}" == 201 && "$(body)" == *"\"duplicate\":false"* ]]'
r="$(json_post att "/api/conversations/$CONV_ID/messages" '{"body":"Hola! Ya te tomamos el pedido"}' -H "Idempotency-Key: $KEY")"
check "repetir con la misma clave (doble clic) → 200 sin duplicar" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"duplicate\":true"* ]]'
queued="$(db_sql "SELECT (SELECT count(*) FROM messages WHERE direction = 'OUT' AND send_status = 'PENDING') || '/' ||
                         (SELECT count(*) FROM outbound_messages WHERE status = 'PENDING') || '/' ||
                         (SELECT count(*) FROM outbox_events WHERE event_type = 'message.send_requested')")"
check "un mensaje PENDING, un envío en cola y un evento en el outbox" '[[ "$queued" == "1/1/1" ]]'
r="$(req att GET /api/whatsapp/status)"
check "sin bot: estado desconectado y 1 mensaje en cola" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"botAlive\":false"* && "$(body)" == *"\"connection\":\"DISCONNECTED\""* && "$(body)" == *"\"pending\":1"* ]]'
r="$(req att GET /api/whatsapp/qr)"; check "ATTENTION no ve el QR → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(json_post att /api/whatsapp/actions '{"action":"LOGOUT"}')"; check "ATTENTION no puede cerrar la sesión de WhatsApp → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req admin GET /api/whatsapp/qr)"; check "ADMIN pide el QR: sin bot no hay QR" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"dataUrl\":null"* ]]'
qr_headers="$(curl -s -D - -o /dev/null -b "$JAR_DIR/admin" "$BASE/api/whatsapp/qr" | tr -d '\r' | tr '[:upper:]' '[:lower:]')"
check "el QR no se cachea (no-store)" '[[ "$qr_headers" == *"cache-control: no-store"* ]]'
r="$(req att PATCH "/api/conversations/$CONV_ID" -H "Origin: $BASE" -H 'Content-Type: application/json' --data "{\"customerId\":$CUSTOMER_ID}")"
check "vincular la conversación al cliente → 200" '[[ "${r%%|*}" == 200 ]]'
r="$(req att POST "/api/conversations/$CONV_ID/read" -H "Origin: $BASE")"
r="$(req att GET /api/conversations)"; check "la bandeja muestra el cliente vinculado y 0 no leídos" '[[ "$(body)" == *"\"customerName\":\"Cliente E2E\""* && "$(body)" == *"\"unreadCount\":0"* ]]'
r="$(req att GET /chats)"; check "ATTENTION ve la pantalla Chats" '[[ "${r%%|*}" == 200 && "$(body)" == *"Conversaciones de WhatsApp"* ]]'
r="$(req admin GET /configuracion)"; check "Configuración muestra la sección WhatsApp" '[[ "${r%%|*}" == 200 && "$(body)" == *"Envíos a revisar"* ]]'

echo "== IA: canal interno del bot, modo IA/HUMANO y ajustes"
bot_req() { local method="$1" path="$2"; shift 2; curl -s -o "$JAR_DIR/body" -w '%{http_code}' -X "$method" -H "Authorization: Bearer $BOT_TOKEN" "$@" "$BASE$path"; }
r="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/internal/bot/context")"; check "canal interno sin token → 401" '[[ "$r" == 401 ]]'
r="$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR_DIR/admin" "$BASE/api/internal/bot/context")"; check "canal interno con sesión de usuario (sin token) → 401" '[[ "$r" == 401 ]]'
r="$(bot_req GET /api/internal/bot/context)"; check "canal interno con token → menú y negocio" '[[ "$r" == 200 && "$(body)" == *"Fainá E2E"* && "$(body)" == *"\"paymentMethods\""* ]]'
r="$(bot_req POST /api/internal/bot/quote -H 'Content-Type: application/json' --data "{\"deliveryType\":\"PICKUP\",\"paymentMethod\":\"CASH\",\"items\":[{\"productId\":$PRODUCT_ID,\"quantity\":3}]}")"
check "cotización del bot calculada por el servidor" '[[ "$r" == 200 && "$(body)" == *"\"totalCents\":300000"* ]]'
BOT_PHONE="+54911$(shuf -i 10000000-99999999 -n 1)"
BOT_CONV="$(db_sql "INSERT INTO conversations (wa_jid, phone_e164) VALUES ('${BOT_PHONE#+}@s.whatsapp.net', '$BOT_PHONE') RETURNING id" | head -n1)"
ORDER_JSON="{\"conversationId\":$BOT_CONV,\"customerName\":\"Cliente Bot E2E\",\"expectedTotalCents\":300000,\"order\":{\"deliveryType\":\"PICKUP\",\"paymentMethod\":\"CASH\",\"items\":[{\"productId\":$PRODUCT_ID,\"quantity\":3}]}}"
r="$(bot_req POST /api/internal/bot/orders -H 'Content-Type: application/json' --data "${ORDER_JSON/300000/1}")"; check "pedido del bot con total distinto al cotizado → 409 PRICE_CHANGED" '[[ "$r" == 409 && "$(body)" == *"PRICE_CHANGED"* ]]'
r="$(bot_req POST /api/internal/bot/orders -H 'Content-Type: application/json' --data "$ORDER_JSON")"; BOT_ORDER="$(json_number id)"
check "pedido del bot → 201" '[[ "$r" == 201 && -n "$BOT_ORDER" ]]'
r="$(req att GET "/api/orders/$BOT_ORDER")"; check "el pedido del bot entra NUEVO, con origen WhatsApp y cliente registrado" '[[ "$(body)" == *"\"status\":\"NEW\""* && "$(body)" == *"\"source\":\"WHATSAPP\""* && "$(body)" == *"Cliente Bot E2E"* ]]'
r="$(req att PATCH "/api/conversations/$BOT_CONV" -H "Origin: $BASE" -H 'Content-Type: application/json' --data '{"mode":"AI"}')"; check "ATTENTION pone un chat en modo IA" '[[ "${r%%|*}" == 200 ]]'
r="$(json_post att "/api/conversations/$BOT_CONV/messages" '{"body":"Te atiendo yo"}' -H "Idempotency-Key: e2e-$(openssl rand -hex 8)")"
check "responder desde el panel apaga la IA en ese chat" '[[ "${r%%|*}" == 201 && "$(db_sql "SELECT mode FROM conversations WHERE id = $BOT_CONV")" == HUMAN ]]'
r="$(req att GET /api/ai/settings)"; check "ATTENTION ve el estado de la IA (apagada por defecto)" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"enabled\":false"* ]]'
r="$(req att PUT /api/ai/settings -H "Origin: $BASE" -H 'Content-Type: application/json' --data '{"enabled":true,"dailyBudgetMicros":1000000}')"; check "ATTENTION no puede activar la IA → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req admin PUT /api/ai/settings -H "Origin: $BASE" -H 'Content-Type: application/json' --data '{"enabled":false,"dailyBudgetMicros":2000000}')"; check "ADMIN cambia el límite diario" '[[ "${r%%|*}" == 200 && "$(body)" == *"\"dailyBudgetMicros\":2000000"* ]]'
r="$(req kit GET /api/ai/settings)"; check "KITCHEN no ve la IA → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req admin GET /configuracion)"; check "Configuración muestra la sección Inteligencia artificial" '[[ "$(body)" == *"Inteligencia artificial"* ]]'

echo "== Campanita de notificaciones (7D)"
db_sql "UPDATE conversations SET needs_human = true, needs_human_reason = 'E2E pidió una persona', needs_human_at = now() WHERE id = $BOT_CONV" >/dev/null
r="$(req att GET /api/notifications)"
check "ATTENTION: avisa el pedido de WhatsApp sin confirmar y el chat derivado" '[[ "${r%%|*}" == 200 && "$(body)" == *"Pedido nuevo por WhatsApp"* && "$(body)" == *"E2E pidió una persona"* ]]'
check "los avisos llevan al pedido y al chat" '[[ "$(body)" == *"/pedidos?pedido=$BOT_ORDER"* && "$(body)" == *"/chats?c=$BOT_CONV"* ]]'
r="$(req kit GET /api/notifications)"; check "KITCHEN no ve la campanita → 403" '[[ "${r%%|*}" == 403 ]]'
db_sql "UPDATE ai_settings SET enabled = true, daily_budget_micros = 1000000 WHERE id = 1;
        INSERT INTO ai_runs (conversation_id, kind, model, outcome, cost_micros) VALUES ($BOT_CONV, 'REPLY', 'e2e', 'REPLIED', 900000)" >/dev/null
r="$(req att GET /api/notifications)"; check "gasto de IA al 90 % del límite → aviso" '[[ "$(body)" == *"La IA ya usó el 90 % del límite de hoy"* ]]'
db_sql "UPDATE ai_settings SET enabled = false WHERE id = 1; UPDATE conversations SET needs_human = false WHERE id = $BOT_CONV" >/dev/null
r="$(req att GET /api/notifications)"; check "al resolverse NO desaparece: queda como resuelto" '[[ "$(body)" == *"E2E pidió una persona"* && "$(body)" == *"\"resolved\":true"* ]]'
r="$(json_post att /api/notifications/dismiss "{\"key\":\"order-$BOT_ORDER\"}")"; check "✕ borra un aviso → 200" '[[ "${r%%|*}" == 200 ]]'
r="$(req att GET /api/notifications)"; check "el aviso borrado con la ✕ ya no aparece; el resto sigue" '[[ "$(body)" != *"order-$BOT_ORDER\""* && "$(body)" == *"E2E pidió una persona"* ]]'
r="$(req admin GET /api/notifications)"; check "ADMIN sigue viendo el aviso que borró ATTENTION" '[[ "$(body)" == *"order-$BOT_ORDER\""* ]]'
r="$(req att POST /api/notifications/clear)"; check "borrar sin Origin del panel → 403" '[[ "${r%%|*}" == 403 ]]'
r="$(req att POST /api/notifications/clear -H "Origin: $BASE")"; check "Borrar notificaciones → 200" '[[ "${r%%|*}" == 200 ]]'
r="$(req att GET /api/notifications)"; check "después de borrar, la lista queda vacía para ATTENTION" '[[ "$(body)" == *"\"items\":[]"* ]]'
r="$(req admin GET /api/notifications)"; check "ADMIN sigue viendo las suyas (el borrado es por persona)" '[[ "$(body)" == *"E2E pidió una persona"* ]]'
r="$(req att GET /pedidos)"; check "la barra superior muestra la campanita" '[[ "$(body)" == *"aria-label=\"Notificaciones"* || "$(body)" == *"title=\"Notificaciones\""* ]]'
r="$(req kit GET /cocina)"; check "KITCHEN no tiene campanita" '[[ "$(body)" != *"title=\"Notificaciones\""* ]]'

echo "== Logout"
r="$(req admin POST /api/auth/logout -H "Origin: $BASE")"; check "logout → 200" '[[ "${r%%|*}" == 200 ]]'
r="$(req admin GET /api/auth/me)"; check "tras logout /api/auth/me → 401" '[[ "${r%%|*}" == 401 ]]'
r="$(req admin GET /pedidos)"; check "tras logout /pedidos → login" '[[ "${r%%|*}" == 307 && "${r#*|}" == *"/login"* ]]'

echo
echo "Resultado: $PASS OK, $FAIL con error"
[[ "$FAIL" -eq 0 ]]
