#!/usr/bin/env bash
# Instala o actualiza la versión de PRODUCCIÓN (servidor o PC del negocio) con el código que hay en esta carpeta
# (por ejemplo, después de `git pull`).
#
#   scripts/update.sh
#
# Pasos: revisa .env → copia de seguridad (si ya había datos) → guarda las imágenes actuales como :previous →
# construye las nuevas → aplica migraciones → levanta todo → espera a que el panel responda.
#
# Volver a la versión anterior si algo sale mal:
#   docker tag rotiseria-panel:previous rotiseria-panel:prod
#   docker tag rotiseria-bot:previous rotiseria-bot:prod
#   scripts/start.sh
# Si la actualización aplicó migraciones, además restaurar la copia hecha al empezar: scripts/restore.sh backups/<carpeta>
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/compose-env.sh

echo "== Revisando .env"
scripts/check-env.sh .env >/dev/null || { scripts/check-env.sh .env; exit 1; }
[[ "$APP_ENV_VALUE" == "production" ]] || { echo "ERROR: este script es para producción (APP_ENV=production en .env)" >&2; exit 1; }

if [[ -n "$("${DC[@]}" ps -q postgres 2>/dev/null)" ]]; then
  echo "== Copia de seguridad antes de actualizar"
  scripts/backup.sh
else
  echo "== Primera instalación (todavía no hay datos que copiar)"
fi

echo "== Guardando la versión actual como :previous"
for image in rotiseria-panel rotiseria-bot; do
  if docker image inspect "$image:prod" >/dev/null 2>&1; then docker tag "$image:prod" "$image:previous"; fi
done

echo "== Construyendo la versión nueva"
"${DC[@]}" build panel bot backup
"${DC[@]}" --profile tools build panel-tools

echo "== Base de datos y migraciones"
"${DC[@]}" up -d --wait postgres redis
"${DC[@]}" run --rm -T migrate up </dev/null

# Las imágenes del panel corren con el usuario `node` (uid 1000). Si la instalación venía del modo desarrollo (panel
# como root), las fotos y el logo quedaron de root: se pasan a ese usuario. No cambia nada si ya estaban bien.
if docker volume inspect "${PROJECT}_uploads" >/dev/null 2>&1; then
  docker run --rm -v "${PROJECT}_uploads":/data postgres:16-alpine chown -R 1000:1000 /data
fi

echo "== Levantando todo"
"${DC[@]}" up -d --wait --remove-orphans

echo "== Estado"
"${DC[@]}" exec -T panel node -e \
  "fetch('http://127.0.0.1:3000/api/health').then(async r=>{const b=await r.json();console.log('panel:',b.status,'· esquema',b.schema.current);process.exit(r.ok?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})" </dev/null
echo
echo "Listo."
print_panel_addresses
print_first_admin
