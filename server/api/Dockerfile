FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.ts license.ts ./
USER node
CMD ["node", "server.ts"]
