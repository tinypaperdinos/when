# Production image: one Node process serves both the API (/trpc) and the built web app.
# Build and run with `docker compose up -d --build` — see "Running it locally" in README.md.

FROM node:24-bookworm-slim AS base
# Prisma's query engine needs OpenSSL, which the slim image doesn't ship.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# The server's postinstall runs `prisma generate`, which needs the schema.
COPY apps/server/prisma/schema.prisma apps/server/prisma/
RUN npm ci \
  && npm exec -w apps/server -- prisma generate
COPY . .
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3001 \
    DATABASE_URL=file:/data/when.db \
    CHECKPOINT_DISABLE=1
# node_modules is copied whole: it holds the generated Prisma client and the Prisma CLI
# that applies migrations at startup.
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/server/prisma apps/server/prisma
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3001
WORKDIR /app/apps/server
# `migrate deploy` only applies pending migrations — it never resets or drops data.
CMD ["sh", "-c", "node /app/node_modules/prisma/build/index.js migrate deploy && exec node dist/index.js"]
