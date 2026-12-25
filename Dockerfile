FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.server.json tsconfig.client.json ./
COPY server ./server
COPY client ./client
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-client ./dist-client

RUN mkdir -p /app/data
EXPOSE 4000

CMD ["node", "dist/index.js"]
