FROM node:22-alpine AS runner
WORKDIR /app

# Install security updates
RUN apk update && apk upgrade && rm -rf /var/cache/apk/*

# Copy package descriptors
COPY package.json ./

# Install production dependencies
RUN npm install --omit=dev

# Copy source files
COPY index.ts parser.ts chunker.ts embedder.ts ./
COPY ../lib ./lib

ENV NODE_ENV=production

# Run decoupled worker daemon
CMD ["node", "--loader", "tsx", "index.ts"]
