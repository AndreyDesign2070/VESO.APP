# ---------- Etapa 1: build del frontend ----------
FROM node:24-bookworm-slim AS build
WORKDIR /app

# Dependencias completas (el build necesita devDependencies)
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Codigo y build (vite build -> ./dist)
COPY . .
RUN npm run build

# ---------- Etapa 2: imagen final ----------
FROM node:24-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Solo dependencias de produccion. tsx esta en dependencies, asi que "npm start" funciona.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# El servidor en produccion sirve ./dist y necesita server.ts + ./server
COPY --from=build /app/dist ./dist
# Configuracion de Firebase: el modulo de recuperacion de claves la lee de process.cwd()
COPY --from=build /app/firebase-applet-config.json ./
COPY server.ts ./
COPY server ./server

# El servidor crea y usa ./data (base JSON, backups, uploads)
RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8080
CMD ["npm", "start"]
