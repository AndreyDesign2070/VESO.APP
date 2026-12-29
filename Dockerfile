# Imagen solo de API para Cloud Run.
# El frontend lo sirve Netlify; este contenedor solo atiende /api/*.
FROM node:24-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Solo dependencias de produccion. tsx esta en dependencies, asi que "npm start" funciona.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Servidor y modulos
COPY server.ts ./
COPY server ./server

# Configuracion de Firebase: el modulo de recuperacion de claves la lee de process.cwd()
COPY firebase-applet-config.json ./

# El servidor crea y usa ./data (base JSON, backups, uploads)
RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8080
CMD ["npm", "start"]
