# Stage 1: install everything (including dev tools like Vite) and build the app.
FROM node:24-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build

# Stage 2: the small image that actually runs in production.
FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY prisma ./prisma
RUN npx prisma generate
COPY --from=build /app/build ./build

# Don't run as root.
USER node

# The host sets PORT (Render uses 10000); 3000 is the local default.
EXPOSE 3000

# Applies any new database migrations, then starts the server.
CMD ["npm", "run", "docker-start"]
