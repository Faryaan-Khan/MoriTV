# Nothing here depends on the processor, so build once on the fast native one.
FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:26-slim
ENV NODE_ENV=production DATA_DIR=/data
WORKDIR /app
# What the server loads at run time. Everything else is already bundled into dist.
COPY --from=build /app/node_modules/ws ./node_modules/ws
COPY --from=build /app/node_modules/livekit-server-sdk ./node_modules/livekit-server-sdk
COPY --from=build /app/node_modules/@livekit/protocol ./node_modules/@livekit/protocol
COPY --from=build /app/node_modules/@bufbuild/protobuf ./node_modules/@bufbuild/protobuf
COPY --from=build /app/node_modules/mmdb-lib ./node_modules/mmdb-lib
COPY --from=build /app/node_modules/@ip-location-db/dbip-country-mmdb/DBIP-LICENSE ./node_modules/@ip-location-db/dbip-country-mmdb/
COPY --from=build /app/node_modules/@ip-location-db/dbip-country-mmdb/dbip-country.mmdb ./node_modules/@ip-location-db/dbip-country-mmdb/
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/shared ./shared
COPY --from=build /app/server ./server
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://localhost:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/main.ts"]
