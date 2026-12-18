FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci && npm cache clean --force

COPY . .
RUN npm run build

FROM node:22-alpine

# su-exec lets the entrypoint drop from root to the unprivileged nodejs user
# after fixing ownership of the Railway volume (mounted as root).
RUN apk add --no-cache su-exec \
  && addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001

WORKDIR /app

COPY --from=builder --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nodejs:nodejs /app/dist ./dist
COPY --from=builder --chown=nodejs:nodejs /app/package*.json ./
COPY --from=builder --chown=nodejs:nodejs /app/public ./public
COPY --from=builder --chown=nodejs:nodejs /app/templates ./templates

# The one-off maintenance scripts (migrations, permission seeding) are run from
# the Railway console against the live database, so they have to exist in the
# runtime image, not just the builder. The seeders parse the permission catalog
# straight from source, so src/constants comes along too — that file is the single
# source of truth they validate against, and copying it beats duplicating it.
COPY --from=builder --chown=nodejs:nodejs /app/scripts ./scripts
COPY --from=builder --chown=nodejs:nodejs /app/src/constants ./src/constants

RUN mkdir -p /app/logs && chown nodejs:nodejs /app/logs

# Stay root so the entrypoint can chown the volume mounted at
# /app/public/uploads (Railway mounts volumes as root); the app itself runs as
# the unprivileged nodejs user via su-exec.
ENV NODE_ENV=production

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:5000/api/health/ready || exit 1

CMD ["sh", "-c", "chown -R nodejs:nodejs /app/public/uploads /app/logs && exec su-exec nodejs node dist/server.js"]
