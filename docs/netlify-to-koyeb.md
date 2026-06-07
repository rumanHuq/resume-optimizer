# Migration Guide: Netlify → Koyeb

This guide documents what would change if you move from Netlify (serverless functions) to [Koyeb](https://www.koyeb.com/) (container platform) to get Playwright/Chromium support for Cloudflare-bypass scraping.

---

## Why Koyeb?

Netlify runs your app as **serverless functions** — sandboxed Node.js with no browser binaries, a hard 10s timeout, and an ephemeral filesystem. Playwright's Chromium cannot run there.

Koyeb runs your app as a **Docker container** — a persistent Linux process where you can install Chromium alongside Node.js. No 10s timeout, no missing binaries.

## Free Tier

| Resource | Koyeb Free |
|----------|-----------|
| RAM | 512 MB |
| vCPU | 0.1 shared |
| Storage | 2 GB SSD |
| Timeout | None (persistent container) |
| Scale-to-zero | Supported (but container restarts on request) |

**Memory note:** Node.js + Chromium may push past 512 MB. You might need the $7/mo Hobby plan (2 GB RAM) if you see OOM kills.

## Files to Change

### 1. `Dockerfile` (new)

```dockerfile
# ---- Build Stage ----
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

# ---- Production Stage ----
FROM mcr.microsoft.com/playwright:v1.60.0-noble
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
EXPOSE 8080
ENV NODE_ENV=production
CMD ["bun", "x", "srvx", "serve", "--entry", "dist/server/server.js", "--static", "dist/client", "--port", "8080", "--prod"]
```

The official Playwright Docker image (`mcr.microsoft.com/playwright`) includes:
- Chromium pre-installed
- All system libraries (libnss3, libatk, libgbm, etc.)
- No `sudo` issues — everything is already present

If this image version goes out of date with the `playwright` npm package, update the tag to match your `package.json` version.

### 2. `.dockerignore` (new)

```
node_modules
dist
.git
.env
logs
*.md
.DS_Store
```

### 3. `vite.config.ts`

Remove or gate the Netlify plugin:

```diff
- import netlify from '@netlify/vite-plugin-tanstack-start';
  import { devtools } from '@tanstack/devtools-vite';
  import { tanstackStart } from '@tanstack/react-start/plugin/vite';
  import viteReact from '@vitejs/plugin-react';
  import { defineConfig } from 'vite';
  import viteTsConfigPaths from 'vite-tsconfig-paths';

  export const isDev = process.env.NODE_ENV !== 'production';
- const developmentPlugins = () => [devtools()];
- const productionPlugins = () => [netlify()];

  const config = defineConfig({
    server: { port: 8080 },
    optimizeDeps: { exclude: ['playwright', 'playwright-core'] },
    plugins: [
      viteTsConfigPaths({ projects: ['./tsconfig.json'] }),
      tanstackStart(),
      viteReact(),
-     ...(isDev ? developmentPlugins() : productionPlugins()),
+     ...(isDev ? [devtools()] : []),
    ],
  });

  export default config;
```

### 4. `package.json`

Add a `start` script for production:

```diff
  "scripts": {
    "dev": "bun --bun vite dev",
    "build": "bun --bun vite build",
    "serve": "bun --bun vite preview",
-   "deploy": "bun run build && bunx netlify deploy --prod"
+   "start": "bun x srvx serve --entry dist/server/server.js --static dist/client --port 8080 --prod",
+   "deploy": "bun run build && koyeb deploy ..."
  }
```

### 5. `src/utils/utils.ts`

Remove the Netlify short-circuit so Playwright can be used in production:

```diff
- const isNetlify = process.env.NETLIFY === 'true' || process.env.NODE_ENV === 'production';

- const FETCH_TIMEOUT_MS = isNetlify ? 8_000 : 15_000;
+ const FETCH_TIMEOUT_MS = 15_000;
```

And in the Cloudflare handling:

```diff
  if (isCloudflareChallenge(html)) {
-   if (isNetlify) {
-     // ... immediate error return
-   }
    try {
      html = await fetchWithPlaywright(url);
    } catch {
      // ...
    }
  }
```

### 6. Delete `netlify.toml` (optional)

The file is ignored if not on Netlify, but removing it avoids confusion.

## Playwright on Koyeb — Known Issues

| Issue | Status |
|-------|--------|
| `sudo playwright install-deps` fails | Avoided by using Playwright Docker image |
| Missing shared libs at runtime | Avoided by using Playwright Docker image |
| Chromium sandbox | Use `--no-sandbox --disable-setuid-sandbox` in launch args (already configured) |
| Memory pressure on free tier | May need $7/mo plan for 2 GB RAM |

## Deploy Steps

1. **Push to GitHub** (or any git provider Koyeb supports)
2. **Create a Koyeb app** → connect your repo
3. **Koyeb auto-detects the Dockerfile** and builds it
4. **Set the port** to **8080** in the Koyeb dashboard
5. **Set environment variables** — copy your `.env` values into Koyeb's env settings
6. **Deploy** — Koyeb builds the image and runs the container

Koyeb watches your git branch and auto-deploys on push (configurable).

## Testing Locally

```bash
# Build the Docker image
docker build -t ast-scorer .

# Run it
docker run -p 8080:8080 \
  -e OPENROUTER_API_KEY=your_key \
  -e AI_MODEL=your_model \
  ast-scorer

# Visit http://localhost:8080
```

## Rollback

If Koyeb doesn't work out, you can revert:
- Restore the Netlify plugin in `vite.config.ts`
- Restore the `isNetlify` check in `utils.ts`
- Restore `netlify.toml`
- Delete `Dockerfile` and `.dockerignore`
- Deploy to Netlify with `bun run deploy`
