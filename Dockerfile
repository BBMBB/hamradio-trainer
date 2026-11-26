FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM dependencies AS test
COPY src/ src/
COPY public/ public/
COPY scripts/ scripts/
COPY test/ test/
COPY data/bnetza/ data/bnetza/
RUN npm run build && npm test

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3080 \
    DATABASE_PATH=/var/lib/hamradio/trainer.sqlite \
    CATALOG_DIR=/app/data/bnetza
RUN install -d -o node -g node /var/lib/hamradio && \
    install -o node -g node /dev/null /var/lib/hamradio/.keep
COPY --from=test /app/node_modules/ node_modules/
COPY --from=test /app/src/ src/
COPY --from=test /app/public/ public/
COPY --from=test /app/scripts/ scripts/
COPY --from=test /app/data/bnetza/ data/bnetza/
COPY package.json ./
USER node
EXPOSE 3080
CMD ["node", "src/server.js"]
