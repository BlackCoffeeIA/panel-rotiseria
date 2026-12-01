#!/usr/bin/env bash
# Carga la DEMOSTRACIÓN para probar el panel: negocio, menú, clientes, ~600 pedidos de 60 días, pedidos en curso
# y chats, todo ficticio y marcado [DEMO]. Crea además dos cuentas de prueba con contraseña provisoria al azar
# (se muestran una sola vez): demo.atencion (Atención) y demo.cocina (Cocina). El admin es el del primer ingreso.
#
#   scripts/demo.sh            # carga la demostración
#   scripts/demo.sh --borrar   # borra TODA esta instalación de demostración (datos, imágenes y sesión de WhatsApp)
#
# Lo más cómodo es usarla en una carpeta aparte creada con `scripts/setup.sh --demo`.
# Solo en desarrollo (APP_ENV=development) y en una base SIN datos reales: si encuentra productos, pedidos o clientes
# que no son [DEMO], no hace nada (ni cargar ni borrar). No manda ningún WhatsApp.
set -euo pipefail

cd "$(dirname "$0")/.."
[[ -f .env ]] || { echo "ERROR: falta .env" >&2; exit 1; }
source scripts/compose-env.sh
[[ "$APP_ENV_VALUE" == "development" ]] || { echo "ERROR: la demo solo se carga con APP_ENV=development" >&2; exit 1; }

action=load
case "${1:-}" in
  "") ;;
  --borrar) action=delete ;;
  *) echo "Uso: scripts/demo.sh [--borrar]" >&2; exit 1 ;;
esac

owner_sql() {
  "${DC[@]}" exec -T postgres sh -c 'psql -X -q -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' _ "$1" </dev/null
}

real_data() {
  owner_sql "SELECT (SELECT count(*) FROM products WHERE name NOT LIKE '[DEMO]%')
                  + (SELECT count(*) FROM orders WHERE customer_name NOT LIKE '[DEMO]%')
                  + (SELECT count(*) FROM customers WHERE full_name NOT LIKE '[DEMO]%')"
}
refuse_real_data() {
  echo "ERROR: esta base tiene productos, pedidos o clientes reales. $1" >&2
  echo "       La demo va en una carpeta aparte: ver scripts/setup.sh --demo" >&2
  exit 1
}

if [[ "$action" == "delete" ]]; then
  "${DC[@]}" up -d --wait postgres
  "${DC[@]}" run --rm -T migrate up </dev/null >/dev/null
  [[ "$(real_data)" == "0" ]] || refuse_real_data "No se borra nada."
  [[ "$(owner_sql "SELECT count(*) FROM products WHERE name LIKE '[DEMO]%'")" != "0" ]] || {
    echo "ERROR: en esta instalación no está cargada la demo. No se borra nada." >&2; exit 1; }
  echo "Se va a borrar TODA esta instalación de demostración ($PROJECT): pedidos, clientes, productos, usuarios,"
  echo "imágenes y la sesión de WhatsApp. Las otras instalaciones no se tocan."
  read -r -p "Para seguir escribí BORRAR: " answer || answer=""
  [[ "$answer" == "BORRAR" ]] || { echo "Cancelado: no se borró nada."; exit 1; }
  "${DC[@]}" down -v --remove-orphans
  echo "Listo: la demostración se borró. Si era una carpeta aparte, ya podés eliminarla."
  exit 0
fi

echo "== Levantando el sistema"
# Primero la base y sus migraciones: el bot no arranca si todavía no existe su usuario de base de datos.
"${DC[@]}" up -d --wait postgres redis
"${DC[@]}" run --rm -T migrate up </dev/null >/dev/null
"${DC[@]}" up -d --wait

[[ "$(real_data)" == "0" ]] || refuse_real_data "La demo no se mezcla con datos de un negocio."

# Los cobros de la demo se registran a nombre del admin: el panel lo crea al arrancar (primer ingreso).
for _ in $(seq 1 30); do
  [[ "$(owner_sql "SELECT count(*) FROM users WHERE role = 'ADMIN' AND deleted_at IS NULL")" != "0" ]] && break
  sleep 2
done

echo "== Cargando datos de demostración"
"${DC[@]}" run --rm -T migrate seed </dev/null | grep -v "^  →" || true

echo "== Imágenes genéricas de los productos"
# Íconos propios del proyecto (ops/demo/images, sin derechos de terceros). Cada producto recibe su copia con nombre
# al azar, como una imagen subida: el negocio la cambia por su foto desde Productos. No pisa imágenes ya puestas.
"${DC[@]}" exec -T panel mkdir -p /app/uploads/products </dev/null
while IFS='|' read -r id name; do
  case "$name" in
    "[DEMO] Pizza"*) icon=pizza ;;
    "[DEMO] Empanada"*) icon=empanada ;;
    "[DEMO] Pollo"*) icon=pollo ;;
    "[DEMO] Milanesa"*) icon=milanesa ;;
    "[DEMO] Tarta"*) icon=tarta ;;
    "[DEMO] Fainá"*) icon=faina ;;
    "[DEMO] Coca"*) icon=gaseosa ;;
    "[DEMO] Agua"*) icon=agua ;;
    "[DEMO] Cerveza"*) icon=cerveza ;;
    "[DEMO] Promo"*) icon=promo ;;
    *) continue ;;
  esac
  file="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n').png"
  "${DC[@]}" cp "ops/demo/images/$icon.png" "panel:/app/uploads/products/$file" </dev/null >/dev/null 2>&1
  owner_sql "UPDATE products SET image_file = '$file', version = version + 1 WHERE id = $id AND image_file IS NULL" >/dev/null
done < <(owner_sql "SELECT id || '|' || name FROM products WHERE name LIKE '[DEMO]%' AND image_file IS NULL AND archived_at IS NULL")
# Mismo dueño que las imágenes subidas desde el panel de producción (usuario `node`).
"${DC[@]}" exec -T panel chown -R 1000:1000 /app/uploads/products </dev/null

echo "== Cuentas de prueba"
for account in "demo.atencion:Atención (demo):ATTENTION" "demo.cocina:Cocina (demo):KITCHEN"; do
  IFS=: read -r username name role <<<"$account"
  if [[ "$(owner_sql "SELECT count(*) FROM users WHERE username = '$username' AND deleted_at IS NULL")" == "0" ]]; then
    "${DC[@]}" run --rm -T panel npm run -s user:create -- --username "$username" --name "$name" --role "$role" --temporary </dev/null
  else
    echo "  $username ya existe (para otra contraseña: scripts/reset-password.sh $username)"
  fi
done

echo
echo "Listo. Entrá con el admin o con estas cuentas."
print_panel_addresses
print_first_admin
