# COIN-OP watchtower and TapeSend relay (one image, two services). Build context: the repo root.
#   docker build -f watchtower/Dockerfile -t coinop-watchtower .
# The role, keys and addresses come from the environment at run time (watchtower/deploy/start.sh); nothing secret is baked in.
FROM node:22-slim
ENV CI=true NODE_ENV=production
RUN corepack enable
WORKDIR /app

# Install only what the watchtower needs (root, watchtower, sim). Every workspace manifest is copied so the lockfile resolves.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY watchtower/package.json watchtower/
COPY sim/package.json sim/
COPY web/package.json web/
COPY compiler/package.json compiler/
RUN pnpm install --frozen-lockfile --prod=false --filter . --filter @coin-op/watchtower --filter @coin-op/sim

# Source: the watchtower, the reference simulator, and the web engine and cabinet definitions it imports.
COPY sim/src sim/src
COPY sim/tsconfig.json sim/
COPY web/src/engine web/src/engine
COPY web/src/cabinets web/src/cabinets
COPY watchtower/src watchtower/src
COPY watchtower/tsconfig.json watchtower/
COPY watchtower/deploy watchtower/deploy

# Runs as root: Railway mounts the /data volume root-owned. The process holds no inbound surface beyond the read-only status page.
CMD ["sh", "/app/watchtower/deploy/start.sh"]
