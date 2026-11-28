# Builds the Murph Reader app and serves it with nginx. Build context: the repository root.
FROM node:22.23.5-alpine AS build
WORKDIR /app
COPY reader/package.json reader/package-lock.json reader/.npmrc ./
RUN npm ci --no-audit --no-fund
COPY reader/ ./
RUN npm test && npm run build

FROM nginx:1.30.6-alpine
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
ENV STT_MODEL=deepdml/faster-whisper-large-v3-turbo-ct2 \
    LLM_MODEL=qwen3:14b \
    DEFAULT_VOICE=af_heart \
    KOKORO_UPSTREAM=kokoro:8880 \
    WHISPER_UPSTREAM=whisper:8000 \
    OLLAMA_UPSTREAM=ollama:11434
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
