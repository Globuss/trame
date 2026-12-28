FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
ENV CI=true NX_DAEMON=false NX_ANALYTICS=false NX_NO_CLOUD=true NX_TUI=false
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM dependencies AS api-dependencies
RUN npm prune --omit=dev --offline --ignore-scripts --no-audit --no-fund

FROM dependencies AS build
COPY tools/assets.mjs ./tools/
RUN npm run assets
COPY . .
RUN npm run build:app

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3333
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY --from=api-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist/apps ./dist/apps
USER node
EXPOSE 3333
CMD ["node", "dist/apps/api/main.js"]
