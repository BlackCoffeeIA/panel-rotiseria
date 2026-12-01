#!/usr/bin/env bash
# Verifica que el archivo de entorno tenga las variables requeridas con valor.
# Nunca imprime los valores. Uso: scripts/check-env.sh [ruta-al-env]   (por defecto .env)
set -euo pipefail

ENV_FILE="${1:-.env}"

REQUIRED=(
  COMPOSE_PROJECT_NAME
  TZ
  POSTGRES_DB
  POSTGRES_USER
  POSTGRES_PASSWORD
  APP_DB_USER
  APP_DB_PASSWORD
  REDIS_PASSWORD
  PANEL_ORIGIN
)

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: no existe $ENV_FILE. Copiá .env.example a .env y completalo." >&2
  exit 1
fi

missing=0
for var in "${REQUIRED[@]}"; do
  # Toma la última definición "VAR=valor" ignorando comentarios.
  value="$(grep -E "^${var}=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
  if [[ -z "$value" ]]; then
    echo "FALTA: $var"
    missing=$((missing + 1))
  else
    echo "ok:    $var"
  fi
done

# Contraseñas mínimamente robustas (longitud, sin mostrar el valor).
for var in POSTGRES_PASSWORD APP_DB_PASSWORD REDIS_PASSWORD; do
  value="$(grep -E "^${var}=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
  if [[ -n "$value" && ${#value} -lt 16 ]]; then
    echo "DÉBIL: $var tiene menos de 16 caracteres"
    missing=$((missing + 1))
  fi
done

app_env_value="$(grep -E "^APP_ENV=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"

# IA: solo avisos; el resto del sistema funciona sin IA.
token="$(grep -E "^BOT_INTERNAL_TOKEN=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
if [[ ${#token} -lt 32 ]]; then
  echo "AVISO: BOT_INTERNAL_TOKEN vacío o corto (mínimo 32): la IA no puede consultar el panel. Generar con: openssl rand -hex 32"
fi
ai="$(grep -E "^AI_ENABLED=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
if [[ "$ai" == "true" ]]; then
  for var in OPENAI_API_KEY OPENAI_MODEL AI_PRICE_INPUT_USD_PER_MTOK AI_PRICE_OUTPUT_USD_PER_MTOK; do
    value="$(grep -E "^${var}=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
    [[ -z "$value" ]] && echo "AVISO: AI_ENABLED=true pero falta $var (la IA no va a arrancar)"
  done
  base_url="$(grep -E "^OPENAI_BASE_URL=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
  if [[ "$base_url" == http://* ]]; then
    echo "AVISO: OPENAI_BASE_URL usa http:// (sin cifrar): solo se acepta para un servidor local o de la red interna"
  fi
fi

install_mode="$(grep -E "^INSTALL_MODE=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"

# Producción en un servidor: dominio y origen HTTPS coherentes (Caddy usa PANEL_DOMAIN; el panel valida Origin con
# PANEL_ORIGIN). En una PC (INSTALL_MODE=pc) no hay dominio: se entra por http://localhost o la IP de la PC.
if [[ "$app_env_value" == "production" && "$install_mode" == "pc" ]]; then
  port="$(grep -E "^PANEL_HOST_PORT=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
  origin="$(grep -E "^PANEL_ORIGIN=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
  if [[ ",$origin," != *",http://localhost:${port:-3000},"* ]]; then
    echo "ERROR: PANEL_ORIGIN tiene que incluir http://localhost:${port:-3000} (el puerto de PANEL_HOST_PORT)"
    missing=$((missing + 1))
  fi
elif [[ "$app_env_value" == "production" ]]; then
  domain="$(grep -E "^PANEL_DOMAIN=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
  origin="$(grep -E "^PANEL_ORIGIN=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
  if [[ -z "$domain" ]]; then
    echo "FALTA: PANEL_DOMAIN (dominio del panel para HTTPS)"
    missing=$((missing + 1))
  elif [[ ",$origin," != *",https://$domain,"* ]]; then
    echo "ERROR: PANEL_ORIGIN tiene que incluir https://$domain"
    missing=$((missing + 1))
  fi
fi

# Copias de seguridad: solo avisos.
backup_key="$(grep -E "^BACKUP_ENCRYPTION_KEY=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
app_env="$(grep -E "^APP_ENV=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
if [[ -z "$backup_key" && "$app_env" != "development" ]]; then
  echo "AVISO: BACKUP_ENCRYPTION_KEY vacía: las copias de seguridad quedan sin cifrar. Generar con: openssl rand -hex 32"
elif [[ -n "$backup_key" && ${#backup_key} -lt 16 ]]; then
  echo "DÉBIL: BACKUP_ENCRYPTION_KEY tiene menos de 16 caracteres"
  missing=$((missing + 1))
fi

if [[ "$missing" -gt 0 ]]; then
  echo "Resultado: $missing problema(s) en $ENV_FILE" >&2
  exit 1
fi
echo "Resultado: $ENV_FILE completo."
