# FubasCord: servidor Node.js (API + tempo real) que também serve o index.html.
FROM node:22-alpine

WORKDIR /app

# Instala as dependências primeiro (cache do Docker)
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && (npm ci --omit=dev || npm install --omit=dev) && npm cache clean --force

COPY server ./server
COPY index.html ./index.html

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server/src/index.js"]
