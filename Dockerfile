FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
VOLUME /data
EXPOSE 3000
# APP_PASSWORD must be given at run time; the server refuses to start without it.
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
