# Bot de Rotiseria Panel — Node 22 + Baileys 6.7.24.
# Etapas: deps → dev (tsx watch, compose.dev.yml) | build → runner (producción, JS compilado, no-root).

FROM node:22-slim AS base
WORKDIR /app
ENV npm_config_update_notifier=false \
    npm_config_fund=false \
    npm_config_audit=false

# Baileys trae `libsignal` desde un repositorio git: git solo se instala en la etapa de dependencias.
FROM base AS deps
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json .npmrc ./
RUN npm ci

# --- Desarrollo: el código llega por bind mount; node_modules queda en un volumen.
# Parte de `deps` (con git) para poder correr `npm ci` dentro del contenedor tras cambiar dependencias.
FROM deps AS dev
ENV NODE_ENV=development
COPY . .
RUN mkdir -p /app/session && chown -R node:node /app
USER node
CMD ["npm", "run", "dev"]

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build && npm prune --omit=dev

# --- Runtime de producción: JS compilado, dependencias de producción, usuario sin privilegios.
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./package.json
# Sesión de WhatsApp en volumen dedicado; solo el usuario del proceso puede leerla.
RUN mkdir -p /app/session && chown node:node /app/session && chmod 700 /app/session
USER node
# Salud: la señal de vida (heartbeat) se escribe en la base; el contenedor verifica que el proceso responda.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "const fs=require('node:fs');const t=Number(fs.readFileSync('/tmp/bot-alive','utf8'));process.exit(Date.now()-t<60000?0:1)"
CMD ["node", "dist/index.js"]
