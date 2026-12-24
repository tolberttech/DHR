FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server server
COPY shared shared
COPY web web
RUN mkdir /data && chown node:node /data
USER node
ENV DHR_DATA=/data HOST=0.0.0.0 PORT=8080 DHR_BEHIND_PROXY=1
VOLUME /data
EXPOSE 8080
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
