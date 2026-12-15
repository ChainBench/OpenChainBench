FROM node:22-alpine
WORKDIR /app
COPY package.json index.mjs ./
USER node
ENV PORT=2112
EXPOSE 2112
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1
CMD ["node", "index.mjs"]
