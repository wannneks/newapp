FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build
ENV NODE_ENV=production
ENV PORT=8080
ENV DB_PATH=/data/data.sqlite
RUN mkdir -p /data
VOLUME /data
EXPOSE 8080
CMD ["node", "server/index.js"]
