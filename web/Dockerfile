# The ShiftSense dashboard, built for production. Used by docker-compose.yml;
# Vercel builds web/ on its own and doesn't use this file.
FROM node:24-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Exact versions from package-lock.json.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Where /api is forwarded. Next.js reads it when building, so it's a build argument.
ARG SHIFTSENSE_API_URL=http://api:8000
ENV SHIFTSENSE_API_URL=$SHIFTSENSE_API_URL
RUN npm run build

FROM node:24-slim
WORKDIR /app
ARG SHIFTSENSE_API_URL=http://api:8000
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    SHIFTSENSE_API_URL=$SHIFTSENSE_API_URL
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 3000
CMD ["npm", "start"]
