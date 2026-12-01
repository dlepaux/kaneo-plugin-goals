# Kaneo with the Goals plugin: the upstream image byte for byte, plus /kaneo, the
# folder Kaneo reads its plugins from at startup. The plugin's build is self-contained (React
# and React Query come from Kaneo's page), so /kaneo holds no dependency tree.
#
# pinned: a nightly, since no release has the plugin system yet.
# Its migrations cannot be rolled back to v2.50.0, so the tag moves only by a reviewed change.
ARG KANEO_VERSION=nightly-f739802
ARG KANEO_DIGEST=sha256:99a0eebb612c340034c3100c893a9b82c78a2b2fec0be361f68decfed39a43eb

# Built on the build machine's own platform: the output is plain JavaScript.
FROM --platform=$BUILDPLATFORM node:24-alpine AS plugin
WORKDIR /src
COPY package.json package-lock.json ./
COPY vendor vendor
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY src src
RUN npm run build \
 && mkdir -p /out/node_modules/kaneo-plugin-goals \
 && cp -R package.json dist /out/node_modules/kaneo-plugin-goals/
COPY deploy/ /out/

FROM ghcr.io/usekaneo/kaneo:${KANEO_VERSION}@${KANEO_DIGEST}
LABEL org.opencontainers.image.source=https://forgejo.lepaux.com/dlepaux/kaneo-plugin-goals
COPY --from=plugin /out/ /kaneo/
