import { createServer } from 'node:http';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const PORT = parseInt(process.env.PORT || '3001', 10);
const MAX_CONCURRENT = parseInt(process.env.MAX_CONCURRENT || '2', 10);

let active = 0;
let browser;

async function getBrowser() {
  if (browser?.isConnected()) return browser;
  browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--single-process',
      '--memory-pressure-off',
      '--max_old_space_size=512',
      '--disable-software-rasterizer',
    ],
  });
  return browser;
}

async function fetchWithPlaywright(url) {
  const br = await getBrowser();
  const ctx = await br.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    if (
      await page
        .title()
        .then((t) => t.includes('Just a moment'))
        .catch(() => false)
    ) {
      await page
        .waitForFunction(() => !document.title.includes('Just a moment'), { timeout: 30000 })
        .catch(() => {});
      await page.waitForTimeout(2000);
    }
    return await page.content();
  } finally {
    await page.close().catch(() => {});
    await ctx.close().catch(() => {});
  }
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET') {
    res.writeHead(405);
    return res.end();
  }

  const parsed = new URL(req.url, `http://localhost:${PORT}`);
  const target = parsed.searchParams.get('url');
  if (!target) {
    res.writeHead(400);
    return res.end(JSON.stringify({ error: 'Missing ?url=' }));
  }

  if (active >= MAX_CONCURRENT) {
    res.writeHead(503);
    return res.end(JSON.stringify({ error: 'Too many concurrent requests' }));
  }

  active++;
  try {
    const html = await fetchWithPlaywright(target);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  } catch (err) {
    res.writeHead(502);
    res.end(JSON.stringify({ error: err.message }));
  } finally {
    active--;
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Sidecar listening on port ${PORT}`);
});

process.on('SIGTERM', async () => {
  if (browser) await browser.close().catch(() => {});
  server.close();
  process.exit(0);
});
