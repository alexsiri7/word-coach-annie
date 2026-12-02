# --- Stage 1: Install dependencies ---
# Pinned to multi-arch manifest list digest for node:22-slim (2026-11-18).
# Keep the major in step with package.json engines, CI's node-version and .nvmrc (checked by build-hygiene.test.ts):
# .npmrc's engine-strict makes npm ci fail otherwise.
# To update: docker manifest inspect node:22-slim --verbose | jq '.[0].Descriptor.digest'
FROM node:22-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee AS deps

RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json* .npmrc ./
COPY prisma ./prisma
RUN npm ci

# --- Stage 2: Build the application ---
FROM node:22-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee AS builder

RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

ARG RAILWAY_GIT_COMMIT_SHA=""

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV RAILWAY_GIT_COMMIT_SHA=${RAILWAY_GIT_COMMIT_SHA}
RUN npx prisma generate
# npm run build's prebuild fetches Punland's content validator from Punland main
# (scripts/punland-validator.mjs). Punland's commit feed changes with every commit to its main,
# so a rebuild of the same Annie commit after a Punland change misses the layer cache and fetches
# the new validator instead of reusing the old build.
ADD https://github.com/alexsiri7/punland/commits/main.atom /tmp/punland-main.atom
RUN npm run build

# --- Stage 3: Production runtime ---
FROM node:22-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee AS runner

RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

WORKDIR /app

ENV NODE_ENV=production
# Cap V8 old-space at 300 MB for the 512 MB Railway plan.
# Measured non-heap RSS overhead ≈ 89 MB (Prisma engine binary, OpenTelemetry
# instrumentation, Node.js module code cache, OS buffers). At 300 MB heap cap,
# V8 fills the cap at steady state: 300 + 89 ≈ 389 MB ≈ 76% of 512 MB — a
# 14% buffer below the 90% alert threshold. See #1040 for measurement details.
# NOTE: Long-term fix is upgrading to 1 GB Railway plan → --max-old-space-size=768.
ENV NODE_OPTIONS="--max-old-space-size=300"

# Next.js standalone output includes only what's needed
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/.skills ./.skills

# Migration runner + migration SQL files
COPY --from=builder /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=builder /app/scripts/sql-tokenizer.mjs ./scripts/sql-tokenizer.mjs
COPY --from=builder /app/scripts/transport-security.mjs ./scripts/transport-security.mjs
COPY --from=builder /app/scripts/auth-configuration.mjs ./scripts/auth-configuration.mjs
COPY --from=builder /app/scripts/secret-strength.mjs ./scripts/secret-strength.mjs
COPY --from=builder /app/scripts/database-schema.mjs ./scripts/database-schema.mjs
# CA that verifies the Supabase pooler certificate, named by DATABASE_URL's sslrootcert (#1585)
COPY --from=builder /app/certs ./certs
# Encryption keyring (also read by migrate.mjs) and the startup re-encryption sweep
COPY --from=builder /app/scripts/encryption-keyring.mjs ./scripts/encryption-keyring.mjs
COPY --from=builder /app/scripts/reencrypt.mjs ./scripts/reencrypt.mjs
COPY --from=builder /app/prisma/migrations ./prisma/migrations

USER nextjs

EXPOSE 3000

# A failed re-encryption sweep blocks startup: reads never encrypt values
# stored as plaintext, so the sweep is the only thing that does.
CMD ["sh", "-c", "node scripts/migrate.mjs && node scripts/reencrypt.mjs && exec node server.js"]
