FROM node:20-slim AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:20-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=build /app/src/infrastructure/db ./src/infrastructure/db

EXPOSE 4000

CMD ["sh", "-c", "node dist/infrastructure/db/migrate.js && node dist/infrastructure/db/seed.js && node dist/index.js"]
