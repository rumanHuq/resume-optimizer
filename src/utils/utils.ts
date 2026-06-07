import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';

const LOG_FILE = join(process.cwd(), 'logs', 'job_parse_failures.jsonl');

const isNetlify = process.env.NETLIFY === 'true' || process.env.NODE_ENV === 'production';

const FETCH_TIMEOUT_MS = isNetlify ? 8_000 : 15_000;
const PW_TIMEOUT_MS = 30_000;

const abortSignalTimeout = (ms: number) => {
  if (typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
};

interface PwBrowser {
  isConnected: () => boolean;
  close: () => Promise<void>;
  newContext: (options?: {
    userAgent?: string;
  }) => Promise<{
    newPage: () => Promise<{
      goto: (u: string, o?: Record<string, unknown>) => Promise<unknown>;
      title: () => Promise<string>;
      waitForFunction: (fn: () => boolean, o?: Record<string, unknown>) => Promise<unknown>;
      waitForTimeout: (ms: number) => Promise<void>;
      content: () => Promise<string>;
      close: () => Promise<void>;
    }>;
    close: () => Promise<void>;
  }>;
}

let pwBrowser: PwBrowser | null = null;

async function getBrowser(): Promise<PwBrowser> {
  if (pwBrowser?.isConnected() === true) {
    return pwBrowser;
  }
  const { chromium } = await import('playwright');
  pwBrowser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  return pwBrowser;
}

async function closeBrowser(): Promise<void> {
  if (pwBrowser !== null) {
    await pwBrowser.close().catch(() => {});
    pwBrowser = null;
  }
}

function isCloudflareChallenge(html: string): boolean {
  return (
    html.includes('Just a moment') ||
    html.includes('cf-browser-verify') ||
    html.includes('challenge-platform')
  );
}

async function fetchWithPlaywright(url: string): Promise<string> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    if (
      await page
        .title()
        .then((t) => isCloudflareChallenge(`<title>${t}</title>`))
        .catch(() => false)
    ) {
      await page
        .waitForFunction(() => !document.title.includes('Just a moment'), { timeout: PW_TIMEOUT_MS })
        .catch(() => {});
      await page.waitForTimeout(2000);
    }
    const html = await page.content();
    return html;
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

function logParseFailure(entry: { url: string; source: string; reason: string; strategy?: string }): string {
  const logId = `JOB-${crypto.randomUUID().slice(0, 8)}`;
  const logLine = `${JSON.stringify({ logId, timestamp: new Date().toISOString(), ...entry })}\n`;
  appendFile(LOG_FILE, logLine).catch(() => {});
  return logId;
}

export function getJobId(link: string) {
  try {
    const parsedUrl = new URL(link);

    // Strict host check
    if (!parsedUrl.hostname.endsWith('linkedin.com')) {
      return null;
    }

    // Case 1: jobId is in the query parameters (e.g., currentJobId=...)
    const currentJobId = parsedUrl.searchParams.get('currentJobId');
    if (currentJobId !== null) return currentJobId;

    // Case 2: jobId is in the path (e.g., /jobs/view/4386729468/)
    const pathSegments = parsedUrl.pathname.split('/');
    const viewIndex = pathSegments.indexOf('view');

    if (viewIndex !== -1 && pathSegments[viewIndex + 1].length > 0) {
      return pathSegments[viewIndex + 1];
    }

    return null;
  } catch {
    return null;
  }
}

function getLinkedInApiLink(link: string) {
  const jobId = getJobId(link);
  if (typeof jobId !== 'string' || jobId.length === 0) return null;
  return `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`;
}

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.5',
  'Accept-Encoding': 'gzip, deflate, br',
  Referer: 'https://www.google.com/',
  'Upgrade-Insecure-Requests': '1',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  DNT: '1',
  Connection: 'keep-alive',
};

async function parseLinkedinJobPostToMarkdown(linkedInLink: string) {
  const html = await fetch(linkedInLink, {
    signal: abortSignalTimeout(FETCH_TIMEOUT_MS),
    headers: BROWSER_HEADERS,
  }).then((d) => d.text());

  const $ = cheerio.load(html);
  const jobTitleHtml = $('.top-card-layout__title').html();
  const jobDescription = $('.show-more-less-html').html();
  if (jobTitleHtml === null || jobDescription === null) return null;

  const jobTitle = $(jobTitleHtml).text().trim();
  const jobLocation = $('.top-card-layout__first-subline .topcard__flavor--bullet').first().text().trim();
  const content = `<h2>${jobTitleHtml}</h2>`.concat(jobDescription);
  return { content, title: jobTitle, location: jobLocation !== '' ? jobLocation : undefined };
}

export async function getLinkedInJobMarkDown(
  linkedInJobUrl: string,
): Promise<{ content: string; title?: string; location?: string } | null> {
  if (linkedInJobUrl.length === 0) return null;
  const turndownService = new TurndownService();
  const linkedInAPILink = getLinkedInApiLink(linkedInJobUrl);
  if (linkedInAPILink === null) return null;

  const linkedInJobPageHtml = await parseLinkedinJobPostToMarkdown(linkedInAPILink);
  if (linkedInJobPageHtml === null) return null;

  const content = turndownService.turndown(linkedInJobPageHtml.content);

  return { content, title: linkedInJobPageHtml.title, location: linkedInJobPageHtml.location };
}

export async function fetchJobDescriptionFromUrl(
  url: string,
): Promise<
  { content: string; title?: string; location?: string; logId?: string } | { content: null; logId: string }
> {
  let source: string;
  try {
    const parsedUrl = new URL(url);
    source = parsedUrl.hostname;
    // Use LinkedIn-specific parsing for LinkedIn URLs
    if (parsedUrl.hostname.endsWith('linkedin.com')) {
      const result = await getLinkedInJobMarkDown(url);
      if (result === null) {
        const logId = logParseFailure({
          url,
          source: 'linkedin',
          reason: 'LinkedIn parsing returned no content',
        });
        return { content: null, logId };
      }
      return { content: result.content, title: result.title, location: result.location };
    }
  } catch {
    const logId = logParseFailure({ url, source: 'unknown', reason: 'Invalid URL' });
    return { content: null, logId };
  }

  // Generic web scraping for other job sites
  try {
    let html: string;
    const simpleResponse = await fetch(url, {
      signal: abortSignalTimeout(FETCH_TIMEOUT_MS),
      headers: BROWSER_HEADERS,
    });
    html = await simpleResponse.text();
    if (isCloudflareChallenge(html)) {
      if (isNetlify) {
        const logId = logParseFailure({
          url,
          source,
          reason: 'Cloudflare challenge — cannot bypass in serverless environment',
        });
        return { content: null, logId };
      }
      try {
        html = await fetchWithPlaywright(url);
      } catch {
        const logId = logParseFailure({ url, source, reason: 'Cloudflare challenge could not be bypassed' });
        return { content: null, logId };
      }
    }

    const $ = cheerio.load(html);

    // Extract title from <title> tag, clean common suffixes
    const rawTitle = $('title').first().text().trim();
    const title =
      rawTitle !== ''
        ? rawTitle.split(' - ')[0].split(' | ')[0].split(' – ')[0].split(' — ')[0].trim()
        : undefined;

    // Try to extract location from JSON-LD structured data
    let location: string | undefined;
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const parsed = JSON.parse($(el).html() ?? '');
        const jsonLd = Array.isArray(parsed) ? parsed[0] : parsed;
        const addressLocality: string | undefined = jsonLd?.jobLocation?.address?.addressLocality;
        const locationName: string | undefined = jsonLd?.jobLocation?.name;
        if (addressLocality !== undefined) {
          location = addressLocality;
        } else if (locationName !== undefined) {
          location = locationName;
        }
      } catch {
        // skip invalid JSON-LD
      }
    });

    // Fallback: search meta tags for location
    location ??=
      $('meta[name="jobLocation"]').attr('content') ??
      $('meta[property="og:locality"]').attr('content') ??
      $('meta[name="location"]').attr('content');

    // Remove everything non-content: navigation, chrome, metadata, interactive
    $(
      'script, style, link, meta, noscript, iframe, nav, header, footer, aside, ' +
        'sidebar, .sidebar, #sidebar, [role="navigation"], [role="banner"], [role="contentinfo"], ' +
        '.nav, .navbar, .menu, .footer, .header, ' +
        'form, button, select, input, textarea, ' +
        '.social, .share, .comments, .related, .recommended',
    ).remove();

    // Remove all links but keep their text
    $('a').each((_, el) => {
      const text = $(el).text().trim();
      if (text.length > 0) {
        $(el).replaceWith(text);
      } else {
        $(el).remove();
      }
    });

    // Extract remaining body text
    const bodyText = $('body').text().trim().replace(/\s+/g, ' ');

    if (bodyText.length < 100) {
      const logId = logParseFailure({ url, source, reason: 'No meaningful content extracted' });
      return { content: null, logId };
    }

    return { content: bodyText, title, location };
  } catch (error) {
    const logId = logParseFailure({
      url,
      source,
      reason: `Fetch/parse error: ${error instanceof Error ? error.message : String(error)}`,
    });
    return { content: null, logId };
  }
}

process.once('SIGTERM', () => {
  void closeBrowser();
});
process.once('SIGINT', () => {
  void closeBrowser();
});
