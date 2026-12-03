import * as cheerio from 'cheerio';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const JUNK_EMAIL_PARTS = [
  'example.com',
  'sentry.io',
  'wixpress.com',
  'shopify.com',
  'wordpress.org',
  'cloudflare.com',
  'googleapis.com',
  'schema.org',
  'w3.org',
  'gravatar.com',
  'mysite.com',
  'yourdomain.com',
  'domain.com',
  'noreply',
  'no-reply',
  'donotreply',
  'mailer-daemon',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.svg',
  '.gif',
  '.css',
  '.js',
  '@2x',
  '@3x',
];

async function fetchHtml(url, timeoutMs = 8000) {
  const start = Date.now();
  const res = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    return null;
  }
  const html = await res.text();
  return { html, ms: Date.now() - start, finalUrl: res.url };
}

/** Decode Cloudflare data-cfemail hex XOR obfuscation */
function decodeCfEmails(html) {
  const results = [];
  const re = /data-cfemail="([0-9a-fA-F]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      const hex = m[1];
      const key = parseInt(hex.slice(0, 2), 16);
      let email = '';
      for (let i = 2; i < hex.length; i += 2) {
        email += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
      }
      if (email.includes('@')) results.push(email);
    } catch {
      // ignore malformed hex
    }
  }
  return results;
}

function extractEmails(text, siteDomain = '') {
  const decoded = text.replace(/%40/gi, '@').replace(/&#64;/g, '@').replace(/\s*\[at\]\s*/gi, '@');
  const found = [...(decoded.match(EMAIL_RE) || []), ...decodeCfEmails(text)];
  const cleaned = [];
  const seen = new Set();

  for (const raw of found) {
    const email = raw.toLowerCase().replace(/^[.\-_]+|[.\-_]+$/g, '');
    if (seen.has(email)) continue;
    if (JUNK_EMAIL_PARTS.some((j) => email.includes(j))) continue;
    if (email.length > 70 || email.split('@')[0].length < 2) continue;
    seen.add(email);
    cleaned.push(email);
  }

  // Rank: same-domain business emails first, then founder/hello/admin/contact/care/support
  const priority = [
    'founder',
    'founders',
    'hello',
    'hi',
    'admin',
    'contact',
    'collab',
    'partnerships',
    'marketing',
    'team',
    'info',
    'care',
    'support',
    'help',
  ];
  cleaned.sort((a, b) => {
    const aSame = siteDomain && a.endsWith(`@${siteDomain}`) ? 0 : 1;
    const bSame = siteDomain && b.endsWith(`@${siteDomain}`) ? 0 : 1;
    if (aSame !== bSame) return aSame - bSame;
    const pa = priority.findIndex((p) => a.startsWith(`${p}@`));
    const pb = priority.findIndex((p) => b.startsWith(`${p}@`));
    return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
  });
  return cleaned;
}

/** Fallback: check public web index for "@domain.com" if the website itself hides emails */
async function findDomainEmailsOnWeb(domain) {
  try {
    const q = `"@${domain}" email OR contact`;
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    return extractEmails(html, domain).filter((e) => e.endsWith(`@${domain}`));
  } catch {
    return [];
  }
}

/**
 * Crawl homepage + contact/about/Shopify policy pages in parallel to reliably find
 * contact emails, socials, launch stage, USP copy, and technical/UX audit findings.
 */
export async function analyzeWebsite(websiteUrl) {
  const base = websiteUrl.replace(/\/+$/, '');
  const siteDomain = new URL(base).hostname.replace(/^www\./i, '').toLowerCase();

  const home = await fetchHtml(base, 10000);
  if (!home) {
    throw new Error(`Could not fetch ${base}`);
  }

  const $ = cheerio.load(home.html);
  const title = $('title').first().text().trim();
  const metaDesc = $('meta[name="description"]').attr('content')?.trim() || '';
  const ogTitle = $('meta[property="og:title"]').attr('content')?.trim() || '';
  const ogImage = $('meta[property="og:image"]').attr('content')?.trim() || '';

  const socials = {};
  const subpageCandidates = new Set();

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    const low = href.toLowerCase();
    if (low.includes('instagram.com/') && !socials.instagram) socials.instagram = href;
    if (low.includes('linkedin.com/') && !socials.linkedin) socials.linkedin = href;
    if ((low.includes('twitter.com/') || low.includes('x.com/')) && !socials.x) socials.x = href;
    if (low.includes('wa.me/') || low.includes('api.whatsapp.com')) socials.whatsapp = href;

    if (
      (low.includes('contact') || low.includes('about') || low.includes('privacy') || low.includes('terms')) &&
      !low.startsWith('mailto:') &&
      !low.startsWith('tel:') &&
      !low.startsWith('#')
    ) {
      try {
        const resolved = new URL(href, base);
        if (resolved.hostname === new URL(base).hostname && resolved.pathname !== '/') {
          subpageCandidates.add(resolved.origin + resolved.pathname);
        }
      } catch {
        // ignore bad href
      }
    }
  });

  // Always include common D2C / Shopify contact & policy paths (most reliable email sources!)
  const commonPaths = [
    '/contact',
    '/contact-us',
    '/pages/contact-us',
    '/pages/contact',
    '/pages/about-us',
    '/about',
    '/policies/contact-information',
    '/policies/privacy-policy',
  ];
  for (const p of commonPaths) {
    subpageCandidates.add(`${base}${p}`);
  }

  // Technical & UX audit signals
  const auditSignals = [];
  if (!ogTitle || !ogImage) {
    auditSignals.push('Missing OpenGraph link preview cards (og:title / og:image) for WhatsApp & Instagram DM shares');
  }
  if (!metaDesc) {
    auditSignals.push('Missing meta description tag (reduces Google & AI search visibility)');
  }
  if (!socials.whatsapp && !/whatsapp/i.test(home.html)) {
    auditSignals.push('No WhatsApp quick-capture or automated chat flow detected on the site');
  }
  if (home.ms > 2200) {
    auditSignals.push(`Slow initial server response (${home.ms}ms)`);
  }

  let missingAltCount = 0;
  let totalImgs = 0;
  $('img').each((_, img) => {
    totalImgs++;
    if (!($(img).attr('alt') || '').trim()) missingAltCount++;
  });
  if (totalImgs >= 4 && missingAltCount / totalImgs > 0.5) {
    auditSignals.push(`${missingAltCount}/${totalImgs} images are missing alt attributes (SEO & accessibility gap)`);
  }

  const rawEmailSources = [home.html];
  $('a[href^="mailto:"]').each((_, el) => {
    rawEmailSources.push($(el).attr('href') || '');
  });

  // Extract readable homepage copy
  $('script, style, noscript, svg').remove();
  const headings = [];
  $('h1, h2, h3').each((_, el) => {
    const t = $(el).text().replace(/\s+/g, ' ').trim();
    if (t && t.length < 140) headings.push(t);
  });
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();

  let stage = 'Live Store / Brand';
  if (/waitlist|coming soon|launching soon|join the founding|early access/i.test(bodyText)) {
    stage = 'Pre-Launch / Waitlist';
    auditSignals.push('Pre-launch waitlist stage — strong window for launch site polish, shoot & WhatsApp waitlist automation');
  }

  // Check if homepage already yielded a same-domain email; still crawl contact/about in parallel for better intel
  const targets = [...subpageCandidates].slice(0, 8);
  const subResults = await Promise.allSettled(targets.map((u) => fetchHtml(u, 6000)));

  let subText = '';
  for (const r of subResults) {
    if (r.status === 'fulfilled' && r.value) {
      rawEmailSources.push(r.value.html);
      const $s = cheerio.load(r.value.html);
      $s('a[href^="mailto:"]').each((_, el) => rawEmailSources.push($s(el).attr('href') || ''));
      $s('script, style, noscript, svg').remove();
      if (subText.length < 1600) {
        subText += ' ' + $s('body').text().replace(/\s+/g, ' ').trim().slice(0, 700);
      }
    }
  }

  let emails = extractEmails(rawEmailSources.join('\n'), siteDomain);

  // If website hid emails behind JS/forms, search publicly indexed "@domain.com" addresses
  if (emails.length === 0) {
    emails = await findDomainEmailsOnWeb(siteDomain);
  }

  const combinedExcerpt = [
    title ? `Title: ${title}` : '',
    metaDesc ? `Meta: ${metaDesc}` : '',
    headings.length ? `Headings: ${headings.slice(0, 10).join(' | ')}` : '',
    `Copy: ${bodyText.slice(0, 2200)}`,
    subText ? `Subpages: ${subText.slice(0, 1200)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const brandName = title ? title.split(/[|\-–—:·]/)[0].trim() : siteDomain;

  return {
    name: brandName.slice(0, 48),
    title,
    metaDesc,
    stage,
    emails,
    primary_email: emails[0] || '',
    socials,
    audit_signals: auditSignals,
    raw_excerpt: combinedExcerpt.slice(0, 4000),
  };
}
