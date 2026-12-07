# Imagen del backend para los stacks de Portainer (compose.deploy.yaml).
# Basado en la guía de despliegue reutilizable de la empresa (sección 4).

# --- build: dev deps + compilación (también lo usa el servicio migrator: tiene tsx y drizzle) ---
FROM --platform=linux/amd64 node:22-bookworm-slim AS build
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# --- runtime: solo dependencias de producción y el build ---
FROM --platform=linux/amd64 node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod
COPY --from=build /app/dist ./dist

# Carpeta de fotos (UPLOADS_DIR). Se crea con dueño node ANTES del USER para que el volumen
# con nombre que se monta acá herede esos permisos la primera vez.
RUN mkdir -p /app/uploads && chown node:node /app/uploads

USER node

EXPOSE 3000

# Liveness puro (no toca la base). La imagen slim no trae curl: se usa el fetch de Node.
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
