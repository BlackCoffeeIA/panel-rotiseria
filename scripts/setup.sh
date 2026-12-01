#!/usr/bin/env bash
# Crea el archivo .env con contraseñas al azar, para no tener que inventarlas ni copiarlas a mano.
#
#   scripts/setup.sh                                      # negocio en una PC (Windows con WSL, Linux o Mac)
#   scripts/setup.sh --production pedidos.midominio.com   # servidor con dominio y HTTPS
#   scripts/setup.sh --demo                               # carpeta aparte solo para la demostración (puerto 3100)
#   scripts/setup.sh --dev                                # desarrollo (para quien modifica el código)
#
# La demo usa otro nombre de proyecto y otros puertos: puede convivir con la instalación real sin mezclar datos.
# No pisa un .env existente. Las contraseñas no se muestran: quedan solo en .env (permisos 600).
set -euo pipefail

cd "$(dirname "$0")/.."

mode=pc
domain=""
case "${1:-}" in
  "") ;;
  --demo) mode=demo ;;
  --dev) mode=dev ;;
  --production)
    mode=production
    domain="${2:-}"
    [[ "$domain" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$ ]] || {
      echo "ERROR: falta el dominio o no es válido. Ejemplo: scripts/setup.sh --production pedidos.mirotiseria.com" >&2
      exit 1
    }
    ;;
  *) echo "Uso: scripts/setup.sh [--production <dominio> | --demo | --dev]" >&2; exit 1 ;;
esac

if [[ -e .env ]]; then
  echo "Ya existe un archivo .env: no lo toco (tiene las contraseñas de esta instalación)."
  echo "Para revisarlo: scripts/check-env.sh"
  exit 0
fi

secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }

case "$mode" in
  pc) template=.env.pc.example ;;
  production) template=.env.production.example ;;
  *) template=.env.example ;;
esac

umask 077
sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(secret)|" \
    -e "s|^APP_DB_PASSWORD=.*|APP_DB_PASSWORD=$(secret)|" \
    -e "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=$(secret)|" \
    -e "s|^BOT_INTERNAL_TOKEN=.*|BOT_INTERNAL_TOKEN=$(secret)$(secret)|" \
    -e "s|^BACKUP_UID=.*|BACKUP_UID=$(id -u)|" \
    -e "s|^BACKUP_GID=.*|BACKUP_GID=$(id -g)|" \
    "$template" > .env.tmp

case "$mode" in
  pc)
    sed -i -e "s|^BACKUP_ENCRYPTION_KEY=.*|BACKUP_ENCRYPTION_KEY=$(secret)$(secret)|" .env.tmp
    ;;
  production)
    sed -i -e "s|^PANEL_DOMAIN=.*|PANEL_DOMAIN=$domain|" \
           -e "s|^PANEL_ORIGIN=.*|PANEL_ORIGIN=https://$domain|" \
           -e "s|^BACKUP_ENCRYPTION_KEY=.*|BACKUP_ENCRYPTION_KEY=$(secret)$(secret)|" .env.tmp
    ;;
  demo)
    sed -i -e "s|^COMPOSE_PROJECT_NAME=.*|COMPOSE_PROJECT_NAME=rotiseria-demo|" \
           -e "s|^POSTGRES_HOST_PORT=.*|POSTGRES_HOST_PORT=5442|" \
           -e "s|^REDIS_HOST_PORT=.*|REDIS_HOST_PORT=6389|" \
           -e "s|^PANEL_HOST_PORT=.*|PANEL_HOST_PORT=3100|" \
           -e "s|^PANEL_ORIGIN=.*|PANEL_ORIGIN=http://localhost:3100,http://127.0.0.1:3100|" \
           -e "s|^BACKUP_ENABLED=.*|BACKUP_ENABLED=false|" .env.tmp
    ;;
esac
mv .env.tmp .env
chmod 600 .env

echo "Listo: se creó .env con contraseñas nuevas al azar."
scripts/check-env.sh .env >/dev/null || { scripts/check-env.sh .env; exit 1; }
echo "Configuración revisada: OK"
echo
case "$mode" in
  pc|production)
    echo "IMPORTANTE: guardá una copia del archivo .env en un pendrive (o en un gestor de contraseñas)."
    echo "Tiene la clave de las copias de seguridad: sin ella no se pueden restaurar."
    echo
    echo "Siguiente paso: scripts/update.sh"
    ;;
  demo) echo "Siguiente paso: scripts/demo.sh   (después abrí http://localhost:3100)" ;;
  dev) echo "Siguiente paso: scripts/start.sh" ;;
esac
