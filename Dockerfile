# Multi-stage build for the Next.js app (standalone output).
# Digest pinning is enforced for dependency updates via renovate.json (pinDigests: true).
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-alpine AS build
WORKDIR /app
# NEXT_PUBLIC_* values are inlined into client bundles at build time by Next.js.
# The VAPID public key is not a secret (it is the public half of an asymmetric
# key pair), so passing it as a build ARG is safe.  The private key and
# dispatch token stay in runtime-only environment variables and are never baked
# into the image.
ARG NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY=""
ENV NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY=${NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -g 1001 -S nodejs && adduser -u 1001 -S nextjs -G nodejs
COPY --from=build --chown=root:nodejs /app/.next/standalone ./
COPY --from=build --chown=root:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=root:nodejs /app/public ./public
# Attachments (ADR-0026): the named volume mounted here takes this folder's
# owner on first use, so it must exist and belong to nextjs before USER.
# App binaries and static assets stay root-owned and non-writable by nextjs.
RUN chmod -R a-w /app/.next /app/public /app/node_modules /app/server.js 2>/dev/null || true \
  && mkdir -p /app/uploads && chown nextjs:nodejs /app/uploads && chmod 0750 /app/uploads
ENV UPLOADS_DIR=/app/uploads
USER nextjs
EXPOSE 3000
ENV HOSTNAME=0.0.0.0 PORT=3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
