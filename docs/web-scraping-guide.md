# Web Scraping Guide: Job Description Extraction

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Strategy 1: LinkedIn-Specific Scraping](#strategy-1-linkedin-specific-scraping)
4. [Strategy 2: Generic URL Scraping](#strategy-2-generic-url-scraping)
5. [Strategy 3: Cloudflare Bypass with Playwright](#strategy-3-cloudflare-bypass-with-playwright)
6. [Error Handling & Logging](#error-handling--logging)
7. [The Full Pipeline](#the-full-pipeline)
8. [Glossary](#glossary)

---

## Overview

This project extracts job descriptions from URLs to feed into an AI-powered ATS (Applicant Tracking System) scorer. The user pastes a job URL (LinkedIn, Pracuj.pl, or any job board), and the backend fetches the page, strips away all the navigation/chrome, and returns clean job body text.

We use three strategies, tried in order:

| Strategy                      | Fast?        | Bypasses Cloudflare? | Coverage                         |
| ----------------------------- | ------------ | -------------------- | -------------------------------- |
| LinkedIn API                  | Yes          | N/A                  | LinkedIn only                    |
| Generic fetch + Cheerio       | Yes          | No                   | Most sites without JS challenges |
| Playwright (headless browser) | Slow (5-15s) | Yes                  | Any site                         |

---

## Architecture

All scraping logic lives in a single file: [`src/utils/utils.ts`](../src/utils/utils.ts)

The entry point is the exported function `fetchJobDescriptionFromUrl(url)`, which:

1. Parses the URL to determine the source
2. For LinkedIn → uses dedicated LinkedIn parser
3. For everything else → tries simple fetch, falls back to Playwright if Cloudflare blocks it
4. Extracts title/location from the HTML
5. Strips all non-content elements (nav, footer, ads, forms, etc.)
6. Returns clean body text

The function is called from the API route in [`src/routes/api/ats-scorer.ts`](../src/routes/api/ats-scorer.ts).

```mermaid
flowchart TD
    A[User submits job URL] --> B[API route handler]
    B --> C{LinkedIn?}
    C -->|Yes| D[getLinkedInJobMarkDown]
    C -->|No| E[Simple HTTP fetch]
    E --> F{Cloudflare challenge?}
    F -->|Yes| G[Playwright headless browser]
    F -->|No| H[Cheerio parse]
    D --> H
    G --> H
    H --> I[Strip chrome/nav/footer]
    I --> J[Return clean body text]
```

---

## Strategy 1: LinkedIn-Specific Scraping

### Why LinkedIn needs special treatment

LinkedIn loads job details dynamically via JavaScript. A simple HTTP fetch returns an empty shell. However, LinkedIn exposes an internal API endpoint at:

```
https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{jobId}
```

This returns a complete HTML fragment (not a full page), which is easy to parse. No JavaScript rendering required.

### Implementation

**Step 1: Extract the job ID from the URL**

File: `src/utils/utils.ts`, function `getJobId(link)`

LinkedIn job URLs come in two formats:

| Format       | Example                                           |
| ------------ | ------------------------------------------------- |
| Query param  | `linkedin.com/jobs/view/?currentJobId=4386729468` |
| Path segment | `linkedin.com/jobs/view/4386729468/`              |

The function parses the URL and extracts the numeric job ID using either `searchParams.get('currentJobId')` or splitting the path segments after `/view/`.

**Step 2: Build the API URL**

File: `src/utils/utils.ts`, function `getLinkedInApiLink(link)`

```typescript
return `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`;
```

**Step 3: Add browser-like headers**

File: `src/utils/utils.ts`, constant `BROWSER_HEADERS`

LinkedIn (and most job sites) block requests that don't look like a real browser. We send a full set of HTTP headers mimicking Chrome 120:

```typescript
const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ...',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.5',
  Referer: 'https://www.google.com/',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  // ... more headers
};
```

Key headers for bypassing anti-bot measures:

- `User-Agent` — identifies as a real browser
- `Referer` — makes the request look like it came from Google
- `Sec-Fetch-*` headers — modern browsers send these automatically
- `Accept-Encoding: gzip, deflate, br` — tells the server we accept compressed responses

**Step 4: Parse the HTML fragment**

File: `src/utils/utils.ts`, function `parseLinkedinJobPostToMarkdown(linkedInLink)`

We use [Cheerio](https://cheerio.js.org/) (a fast jQuery-like library for server-side HTML parsing) to:

1. Load the HTML: `const $ = cheerio.load(html);`
2. Select the job title: `.top-card-layout__title`
3. Select the job description: `.show-more-less-html`
4. Extract location from: `.topcard__flavor--bullet`
5. Combine into an HTML string

**Step 5: Convert HTML to Markdown**

File: `src/utils/utils.ts`, function `getLinkedInJobMarkDown(linkedInJobUrl)`

We use [Turndown](https://github.com/mixmark-io/turndown) to convert the HTML fragment to Markdown. This gives the AI a clean, structured text format to work with.

---

## Strategy 2: Generic URL Scraping

### How it works

For non-LinkedIn URLs, we fetch the page as-is and use Cheerio to extract the body text. The key challenge: real web pages are full of navigation bars, footers, ads, social sharing widgets, cookie banners, etc. We need to strip all of that away and keep only the job description content.

### Step-by-step

**Step 1: Fetch with browser headers**

File: `src/utils/utils.ts`, lines 186-189 of `fetchJobDescriptionFromUrl`

```typescript
const simpleResponse = await fetch(url, {
  signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), // 15 second timeout
  headers: BROWSER_HEADERS,
});
html = await simpleResponse.text();
```

- `AbortSignal.timeout(15_000)` — automatically cancels the fetch after 15 seconds
- Headers mimic a real browser (see Strategy 1)

**Step 2: Extract the page title**

File: `src/utils/utils.ts`, lines 202-207

```typescript
const rawTitle = $('title').first().text().trim();
const title = rawTitle !== '' ? rawTitle.split(' - ')[0].split(' | ')[0].trim() : undefined;
```

Job sites often format titles like `"Senior Frontend Developer - Pracuj.pl"` or `"Job Title | Company Name"`. We split on common delimiters and take only the first segment.

**Step 3: Extract location from structured data**

File: `src/utils/utils.ts`, lines 209-231

Many job sites embed structured data as JSON-LD (Linked Data) in `<script type="application/ld+json">` tags. This data follows schema.org standards and contains job metadata:

```json
{ "@type": "JobPosting", "jobLocation": { "@type": "Place", "address": { "addressLocality": "Warsaw" } } }
```

We parse all JSON-LD blocks on the page, looking for `jobLocation.address.addressLocality` or `jobLocation.name`. If none found, we fall back to `<meta>` tags:

```typescript
location ??=
  $('meta[name="jobLocation"]').attr('content') ??
  $('meta[property="og:locality"]').attr('content') ??
  $('meta[name="location"]').attr('content');
```

**Step 4: Strip non-content elements**

File: `src/utils/utils.ts`, lines 233-240

This is the most important step. We remove everything that isn't job content using CSS selectors:

```typescript
$(
  'script, style, link, meta, noscript, iframe, ' + // metadata & embeds
    'nav, header, footer, aside, ' + // layout sections
    'sidebar, .sidebar, #sidebar, ' + // sidebars
    '[role="navigation"], [role="banner"], [role="contentinfo"], ' + // ARIA landmarks
    '.nav, .navbar, .menu, .footer, .header, ' + // common class names
    'form, button, select, input, textarea, ' + // interactive elements
    '.social, .share, .comments, .related, .recommended', // widgets
).remove();
```

The rationale:

- **script, style, link, meta, noscript** — not visible content
- **nav, header, footer, aside** — semantic HTML5 layout tags
- **sidebar, .sidebar, #sidebar** — common sidebar class
- **[role="navigation"], [role="banner"]** — ARIA accessibility roles
- **.nav, .navbar, .menu, .footer, .header** — common CSS class names
- **form, button, input** — interactive elements (search bars, apply buttons)
- **.social, .share, .comments** — social media widgets

**Step 5: Strip link tags but keep their text**

File: `src/utils/utils.ts`, lines 242-250

Links (`<a>` tags) contain useful text (like "Senior Frontend Developer") but we don't need the hyperlink. We replace each `<a>` tag with just its text content:

```typescript
$('a').each((_, el) => {
  const text = $(el).text().trim();
  if (text.length > 0) {
    $(el).replaceWith(text);
  } else {
    $(el).remove();
  }
});
```

**Step 6: Extract remaining body text**

File: `src/utils/utils.ts`, line 253

```typescript
const bodyText = $('body').text().trim().replace(/\s+/g, ' ');
```

The `.replace(/\s+/g, ' ')` collapses multiple whitespace characters (newlines, tabs, multiple spaces) into single spaces.

**Step 7: Validate content**

File: `src/utils/utils.ts`, lines 255-258

If the extracted text is less than 100 characters, the page probably didn't contain a job description (or we stripped too aggressively):

```typescript
if (bodyText.length < 100) {
  const logId = logParseFailure({ url, source, reason: 'No meaningful content extracted' });
  return { content: null, logId };
}
```

---

## Strategy 3: Cloudflare Bypass with Playwright

### When is this needed?

Some job sites (like [Pracuj.pl](https://www.pracuj.pl/)) are protected by Cloudflare. Cloudflare presents a JavaScript challenge page before allowing access:

```
HTTP 403 Forbidden
Content: <html><title>Just a moment...</title>...
```

A simple HTTP fetch always gets this challenge page, never the real content. We detect this with:

```typescript
function isCloudflareChallenge(html: string): boolean {
  return (
    html.includes('Just a moment') ||
    html.includes('cf-browser-verify') ||
    html.includes('challenge-platform')
  );
}
```

### What is Playwright?

[Playwright](https://playwright.dev/) is a browser automation library. It launches a real Chromium browser (headless, no visible window) that:

1. Executes JavaScript (Cloudflare's challenge requires JS)
2. Has a real browser TLS fingerprint (not detectable as a bot)
3. Can wait for the challenge to complete

### How it's set up

**Singleton browser instance**

File: `src/utils/utils.ts`, lines 11-37

Launching a browser is expensive (~100ms startup). We reuse a single browser instance across all requests:

```typescript
let pwBrowser: { ... } | null = null;

async function getBrowser() {
  if (pwBrowser?.isConnected() === true) {
    return pwBrowser;
  }
  const { chromium } = await import('playwright');
  pwBrowser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  return pwBrowser;
}
```

Important: Playwright is dynamically `import()`'d (not a static import). This means:

- Vite doesn't bundle it during development (it would crash on native modules)
- It's only loaded when actually needed (first time a Cloudflare site is encountered)

**Configuration: exclude from Vite optimizer**

File: `vite.config.ts`

```typescript
optimizeDeps: { exclude: ['playwright', 'playwright-core'] },
```

This tells Vite's dependency optimizer: "Don't try to pre-bundle Playwright". Playwright has native `.node` modules and a Chromium binary that can't be bundled by esbuild.

**The fetch flow**

File: `src/utils/utils.ts`, function `fetchWithPlaywright(url)`

1. Create a browser context (isolated session, like an incognito window)
2. Set a real browser User-Agent
3. Navigate to the URL
4. Check the page title for "Just a moment" (Cloudflare challenge)
5. If challenged, wait for the title to change (up to 30 seconds)
6. Wait an extra 2 seconds for JavaScript rendering to complete
7. Return the full page HTML

```typescript
async function fetchWithPlaywright(url: string): Promise<string> {
  const browser = await getBrowser();
  const context = await browser.newContext({ userAgent: '...' });
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (await page.title().then((t) => isCloudflareChallenge(`<title>${t}</title>`))) {
      await page.waitForFunction(
        () => !document.title.includes('Just a moment'),
        { timeout: PW_TIMEOUT_MS }, // 30 seconds
      );
      await page.waitForTimeout(2000);
    }
    return await page.content();
  } finally {
    await page.close();
    await context.close();
  }
}
```

**Cleanup on shutdown**

File: `src/utils/utils.ts`, lines 287-292

The browser instance is cleaned up when the server shuts down:

```typescript
process.once('SIGTERM', () => {
  void closeBrowser();
});
process.once('SIGINT', () => {
  void closeBrowser();
});
```

### Comparison: Playwright vs other approaches

| Approach                   | Pros                                 | Cons                                                |
| -------------------------- | ------------------------------------ | --------------------------------------------------- |
| Playwright                 | Works on any site, full JS execution | Heavy (120MB+ with Chromium), slow (5-15s per page) |
| cloudscraper               | Lightweight                          | Deprecated, doesn't always work, not Bun-compatible |
| Scraping API (ScrapingBee) | No local overhead, works everywhere  | Costs money, network latency                        |
| curl-impersonate           | Lightweight, fast                    | Separate binary, not a JS library                   |

Playwright was chosen because:

- It reliably bypasses Cloudflare (tested with Pracuj.pl)
- It's a standard npm package
- It runs locally without external services

---

## Error Handling & Logging

### Structured failure logging

File: `src/utils/utils.ts`, function `logParseFailure(entry)`

Every parse failure is logged to `logs/job_parse_failures.jsonl` with:

- `logId` — unique identifier like `JOB-a1b2c3d4`
- `timestamp` — ISO 8601 datetime
- `url` — the URL that failed
- `source` — hostname of the URL
- `reason` — human-readable failure reason

```typescript
function logParseFailure(entry): string {
  const logId = `JOB-${crypto.randomUUID().slice(0, 8)}`;
  const logLine = `${JSON.stringify({ logId, timestamp: new Date().toISOString(), ...entry })}\n`;
  appendFile(LOG_FILE, logLine).catch(() => {});
  return logId;
}
```

### Failure modes

| Scenario             | Detection                             | User-visible message                         |
| -------------------- | ------------------------------------- | -------------------------------------------- |
| Invalid URL          | `new URL(url)` throws                 | "Invalid URL" → JSON error with logId        |
| LinkedIn parse fails | `getLinkedInJobMarkDown` returns null | "Could not parse job description"            |
| Generic fetch fails  | fetch throws or returns Cloudflare    | Automatic Playwright fallback                |
| Playwright fails     | `fetchWithPlaywright` throws          | "Cloudflare challenge could not be bypassed" |
| No content extracted | bodyText < 100 chars                  | "No meaningful content extracted"            |

### How the API returns errors

File: `src/routes/api/ast-scorer.ts`

```typescript
return new Response(
  JSON.stringify({
    error: 'Could not parse job description from the URL. Please paste the job description manually.',
    logId: result.logId,
  }),
  { status: 400, headers: { 'Content-Type': 'application/json', 'X-Log-Id': result.logId } },
);
```

The `X-Log-Id` header allows the frontend to display the reference ID for diagnosis.

---

## The Full Pipeline

Here's what happens from the moment a user submits a job URL:

```
User submits URL
       │
       ▼
API route (/api/ats-scorer) receives POST request
       │
       ├─ Extract jobUrl from request body
       │
       ▼
fetchJobDescriptionFromUrl(url)
       │
       ├─ LinkedIn? ──Yes──► getLinkedInJobMarkDown(url)
       │                              │
       │                              ├─ Extract job ID from URL
       │                              ├─ Fetch LinkedIn API endpoint
       │                              ├─ Parse HTML with Cheerio
       │                              └─ Convert to Markdown with Turndown
       │
       └─ Other URL ──► Fetch with browser headers + 15s timeout
                              │
                              ├─ Cloudflare challenge detected?
                              │     Yes ──► Playwright headless browser
                              │                  │
                              │                  ├─ Navigate to URL
                              │                  ├─ Wait for challenge resolution (≤30s)
                              │                  └─ Return rendered HTML
                              │
                              └─ Parse HTML with Cheerio
                                     │
                                     ├─ Extract <title> for job title
                                     ├─ Extract location from JSON-LD / meta
                                     ├─ Strip scripts, styles, nav, footer, ads
                                     ├─ Strip <a> tags (keep text)
                                     └─ Return body text
       │
       ▼
AI model scores the CV against the job description
       │
       ▼
Results (title, location, score, criteria) returned to frontend
```

---

## Glossary

| Term                     | Definition                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| **ATS**                  | Applicant Tracking System — software used by companies to manage job applications and screen resumes           |
| **Cheerio**              | A fast, lightweight library for parsing and manipulating HTML on the server (like jQuery but for Node.js/Bun)  |
| **Cloudflare challenge** | A JavaScript-based verification page that Cloudflare presents to detect bots vs real browsers                  |
| **CSS selector**         | A pattern used to select HTML elements, e.g., `.top-card-layout__title` selects elements with that class       |
| **Dynamic import**       | `import('module')` syntax that loads a module at runtime, not at startup                                       |
| **Headless browser**     | A web browser without a graphical user interface, controlled programmatically                                  |
| **JSON-LD**              | JSON for Linked Data — a way to embed structured data in web pages using `<script type="application/ld+json">` |
| **Playwright**           | A browser automation library that can control Chromium, Firefox, and WebKit                                    |
| **Schema.org**           | A vocabulary for structured data on the internet, used by job boards to describe job postings                  |
| **SSR**                  | Server-Side Rendering — rendering web pages on the server instead of in the browser                            |
| **Turndown**             | An HTML to Markdown converter, used to transform job descriptions into a clean format for AI processing        |
| **User-Agent**           | An HTTP header that identifies the client software (browser, bot, etc.) to the server                          |
| **Vite optimizeDeps**    | Vite's pre-bundling mechanism that uses esbuild to speed up development by pre-transforming dependencies       |
