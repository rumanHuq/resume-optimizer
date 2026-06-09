FROM node:20-slim

RUN apt-get update && apt-get install -y \
  chromium \
  --no-install-recommends \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.mjs .
RUN npx playwright install-deps chromium

ENV PORT=3001
EXPOSE 3001

CMD ["node", "server.mjs"]
