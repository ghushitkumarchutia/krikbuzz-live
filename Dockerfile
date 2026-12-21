FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app
COPY package.json package-lock.json .npmrc ./

FROM base AS build
RUN npm ci
COPY tsconfig.server.json ./
COPY server/src ./server/src
COPY shared ./shared
COPY scripts ./scripts
RUN npx tsc -p tsconfig.server.json

FROM base AS runtime
ENV NODE_ENV=production
RUN npm ci --omit=dev && node -e "require('argon2')"
COPY --from=build /app/dist ./dist
COPY db ./db
USER node
EXPOSE 3000
CMD ["node", "dist/server/src/main.js"]
