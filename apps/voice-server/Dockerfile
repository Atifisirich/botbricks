# Long-running container host (Fly.io / Railway / Render / VM). NOT serverless: it holds WebSockets for the length of a call.
# Build from the repo root:  docker build -f apps/voice-server/Dockerfile -t botbricks-voice-server .
FROM node:22-slim
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/channels packages/channels
COPY packages/voice-engine packages/voice-engine
COPY apps/voice-server apps/voice-server
RUN pnpm install --frozen-lockfile --filter @botbricks/voice-server...
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
HEALTHCHECK CMD node -e "fetch('http://localhost:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
WORKDIR /repo/apps/voice-server
# Required env: SARVAM_API_KEY WEBHOOK_SIGNING_SECRET VOICE_SERVER_PUBLIC_URL RESULT_WEBHOOK_URL ; optional PLIVO_AUTH_ID PLIVO_AUTH_TOKEN PLIVO_API_BASE
# Node directly: starting through pnpm adds seconds to a cold start.
CMD ["node", "--import", "tsx", "src/main.ts"]
