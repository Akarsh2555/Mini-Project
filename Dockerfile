FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/engine/package.json packages/engine/
COPY packages/server/package.json packages/server/
COPY packages/ui/package.json packages/ui/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:hosted && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS app
WORKDIR /app
ENV HOST=0.0.0.0 PORT=5174 NODE_ENV=production
COPY --from=build --chown=node:node /app/package*.json /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/packages packages
COPY --from=build --chown=node:node /app/experiments experiments
COPY --from=build --chown=node:node /app/dist dist
COPY --from=build --chown=node:node /app/docker/entrypoint.mjs docker/
USER node
EXPOSE 5174
ENTRYPOINT ["node", "docker/entrypoint.mjs"]
CMD ["serve"]
