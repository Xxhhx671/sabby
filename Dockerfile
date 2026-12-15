FROM node:24-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data

COPY package.json server.js ./
COPY public ./public

RUN mkdir -p /data

EXPOSE 3000
VOLUME ["/data"]

CMD ["node", "server.js"]
