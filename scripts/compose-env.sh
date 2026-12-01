# Configuración común de los scripts (se incluye con `source`, no se ejecuta).
# Define PROJECT y DC: docker compose con los archivos del entorno de esta instalación (APP_ENV e INSTALL_MODE en .env):
# production + INSTALL_MODE=pc → compose.yml + compose.local.yml (negocio en una PC, sin dominio);
# production → compose.yml + compose.prod.yml (servidor con HTTPS); cualquier otro → compose.yml + compose.dev.yml.
# Usar siempre los mismos archivos que la instalación: si no, Compose intenta recrear las redes.

env_value() { grep -E "^$1=" .env 2>/dev/null | tail -n1 | cut -d= -f2- || true; }

PROJECT="${COMPOSE_PROJECT_NAME:-$(env_value COMPOSE_PROJECT_NAME)}"
PROJECT="${PROJECT:-rotiseria-panel}"
APP_ENV_VALUE="${APP_ENV:-$(env_value APP_ENV)}"
INSTALL_MODE_VALUE="${INSTALL_MODE:-$(env_value INSTALL_MODE)}"
if [[ "$APP_ENV_VALUE" == "production" && "$INSTALL_MODE_VALUE" == "pc" ]]; then
  DC=(docker compose --progress quiet -p "$PROJECT" -f compose.yml -f compose.local.yml)
elif [[ "$APP_ENV_VALUE" == "production" ]]; then
  DC=(docker compose --progress quiet -p "$PROJECT" -f compose.yml -f compose.prod.yml)
else
  DC=(docker compose --progress quiet -p "$PROJECT" -f compose.yml -f compose.dev.yml)
fi

# Direcciones para entrar al panel según la instalación (las IP de la red del local se buscan como se puede: en WSL
# se le pregunta a Windows, que es quien está conectado al Wi-Fi).
lan_ips() {
  if grep -qi microsoft /proc/version 2>/dev/null && command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -NonInteractive -Command \
      "(Get-NetIPConfiguration | Where-Object { \$_.IPv4DefaultGateway -ne \$null -and \$_.NetAdapter.Status -eq 'Up' }).IPv4Address.IPAddress" \
      2>/dev/null | tr -d '\r' || true
  elif command -v ip >/dev/null 2>&1; then
    ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p'
  elif command -v ipconfig >/dev/null 2>&1; then
    ipconfig getifaddr en0 2>/dev/null || true
  fi
}

print_panel_addresses() {
  local port
  port="$(env_value PANEL_HOST_PORT)"
  port="${port:-3000}"
  if [[ "$APP_ENV_VALUE" == "production" && "$INSTALL_MODE_VALUE" != "pc" ]]; then
    echo "Panel: https://$(env_value PANEL_DOMAIN)"
    return
  fi
  echo "Panel en esta PC: http://localhost:$port"
  if [[ "$INSTALL_MODE_VALUE" == "pc" && "$(env_value PANEL_BIND)" == "0.0.0.0" ]]; then
    local ip
    for ip in $(lan_ips); do
      [[ "$ip" =~ ^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.) ]] && echo "Desde tablets y celulares del Wi-Fi del local: http://$ip:$port"
    done
  fi
}

# Si el admin todavía tiene la contraseña provisoria del primer ingreso, la muestra (sale en el registro del panel).
print_first_admin() {
  local pending
  pending="$("${DC[@]}" exec -T postgres sh -c \
    'psql -X -q -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*) FROM users WHERE role = '"'"'ADMIN'"'"' AND must_change_password AND deleted_at IS NULL"' \
    </dev/null 2>/dev/null || echo 0)"
  [[ "$pending" != "0" ]] || return 0
  local banner=""
  for _ in $(seq 1 30); do
    banner="$("${DC[@]}" logs --no-log-prefix panel 2>/dev/null | grep -A4 'PRIMER INGRESO' | tail -n5 || true)"
    [[ -n "$banner" ]] && break
    sleep 2
  done
  if [[ -n "$banner" ]]; then
    echo "$banner"
  else
    echo "El admin todavía tiene una contraseña provisoria. Para ver una nueva: scripts/reset-password.sh admin"
  fi
}
