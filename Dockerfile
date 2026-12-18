# Build stage: install everything, generate the brand font catalog, compile the app.
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc ./
# Install scripts are off (see .npmrc): the native modules ship ready-made binaries, and
# this slim image has no toolchain to compile them with.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts && rm -rf .next/cache

# Runtime stage: the compiled app, production dependencies and ffmpeg (for video poster frames).
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 DATA_DIR=/data
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.mjs ./next.config.mjs
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
# The database, uploads and caches all live under /data: mount a persistent volume there.
# (No VOLUME instruction on purpose: Railway rejects it and manages the mount itself.)
EXPOSE 3000
# Started directly rather than through npm, so stop signals reach the server cleanly.
CMD ["node_modules/.bin/next", "start"]
