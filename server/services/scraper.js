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

/** Extract & normalize WhatsApp-ready phone numbers (supports both Indian +91 and US +1 numbers) */
function extractPhones(rawHtml, visibleText, isUsHint = false) {
  const seen = new Set();
  const ordered = [];

  const addDigits = (raw, isWa = false, forceUs = false) => {
    let digits = String(raw || '').replace(/\D+/g, '');
    if (digits.startsWith('0') && digits.length === 11 && !forceUs) {
      digits = `91${digits.slice(1)}`;
    } else if (digits.length === 10) {
      if (forceUs || (isUsHint && !/^[6-9]/.test(digits))) {
        digits = `1${digits}`;
      } else if (isUsHint && forceUs) {
        digits = `1${digits}`;
      } else if (isUsHint) {
        digits = `1${digits}`;
      } else if (/^[6-9]/.test(digits)) {
        digits = `91${digits}`;
      }
    }
    // Reject US toll-free numbers (800, 888, 877, 866, 855, 844, 833) — never on WhatsApp
    if (/^1(800|888|877|866|855|844|833)\d{7}$/.test(digits)) return;
    // Valid international mobile length: 11-14 digits; reject bogus repeating patterns
    if (digits.length < 11 || digits.length > 14) return;
    if (/^(\d)\1{7,}$/.test(digits)) return;
    if (seen.has(digits)) return;
    seen.add(digits);
    ordered.push({ digits, isWa });
  };

  // 1. Direct WhatsApp links (highest confidence)
  const waRe = /(?:wa\.me\/|api\.whatsapp\.com\/send\?[^"'\s]*phone=)(\+?\d{10,15})/gi;
  let m;
  while ((m = waRe.exec(rawHtml)) !== null) {
    addDigits(m[1], true);
  }

  // 2. tel: links
  const telRe = /href=["']tel:([^"']+)["']/gi;
  while ((m = telRe.exec(rawHtml)) !== null) {
    const rawTel = m[1];
    addDigits(rawTel, false, /^\s*\+?1[\s.\-(]/.test(rawTel) || isUsHint);
  }

  // 3. Visible Indian mobile numbers (+91 XXXXX XXXXX)
  const visibleInRe = /(?:\+91[\s.-]?|91[\s.-])[6-9]\d{4}[\s.-]?\d{5}\b/g;
  while ((m = visibleInRe.exec(visibleText)) !== null) {
    addDigits(m[0], false, false);
  }

  // 4. Visible US numbers (+1 (415) 555-0192, +1-212-555-0148, or (310) 555-0183 on US sites)
  const visibleUsRe = /(?:\+1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]([2-9]\d{2})[\s.-](\d{4})\b/g;
  while ((m = visibleUsRe.exec(visibleText)) !== null) {
    const hasExplicitPlus1 = m[0].trim().startsWith('+1');
    if (hasExplicitPlus1 || isUsHint) {
      addDigits(`1${m[1]}${m[2]}${m[3]}`, false, true);
    }
  }

  ordered.sort((a, b) => (a.isWa === b.isWa ? 0 : a.isWa ? -1 : 1));
  return ordered.map((x) => x.digits).slice(0, 5);
}

const GENERIC_EMAIL_PREFIXES = new Set([
  'hello', 'hi', 'hey', 'info', 'contact', 'support', 'care', 'customercare',
  'customerservice', 'help', 'admin', 'sales', 'marketing', 'team', 'shop',
  'store', 'orders', 'order', 'mail', 'office', 'press', 'media', 'pr',
  'collab', 'collabs', 'partnerships', 'founder', 'founders', 'ceo', 'owner',
  'privacy', 'legal', 'billing', 'accounts', 'hr', 'careers', 'jobs', 'enquiry',
  'enquiries', 'inquiry', 'inquiries', 'studio', 'brand', 'connect', 'reach',
  'service', 'services', 'feedback', 'custom', 'bespoke', 'your', 'email', 'test',
]);

const BAD_NAME_WORDS = new Set([
  'the', 'our', 'this', 'that', 'with', 'from', 'into', 'about', 'brand', 'studio',
  'india', 'bengaluru', 'mumbai', 'delhi', 'fashion', 'clothing', 'label', 'store',
  'shop', 'team', 'founders', 'founder', 'company', 'private', 'limited', 'women',
  'men', 'design', 'creative', 'quality', 'modern', 'sustainable', 'artisan',
  'handcrafted', 'luxury', 'homegrown', 'craft', 'story', 'mission', 'vision',
]);

function cleanCandidateFirstName(raw) {
  const first = String(raw || '')
    .trim()
    .split(/\s+/)[0]
    ?.replace(/[^a-zA-Z]/g, '');
  if (!first || first.length < 3 || first.length > 16) return '';
  if (BAD_NAME_WORDS.has(first.toLowerCase())) return '';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** Extract likely founder/owner first name from JSON-LD, About/Story copy, or personal email */
function extractFounderName(rawHtml, fullText, primaryEmail = '') {
  // 1. JSON-LD founder / creator Person name
  const jsonLdRe = /"founder"\s*:\s*\{[^}]*"name"\s*:\s*"([A-Z][a-z]{2,15}(?:\s+[A-Z][a-z]{1,15})?)"/i;
  const mLd = jsonLdRe.exec(rawHtml);
  if (mLd) {
    const n = cleanCandidateFirstName(mLd[1]);
    if (n) return n;
  }

  // 2. Explicit founder/owner mentions in About / Story / Homepage text
  const patterns = [
    /\b(?:co-?founded|founded|started|created|conceptualized|launched)\s+by\s+([A-Z][a-z]{2,15})(?:\s+[A-Z][a-z]{1,15})?/g,
    /\b(?:founder|co-?founder|owner|creative director)\s*(?:&amp;|&|and)?\s*(?:ceo|designer|founder)?\s*[:,\-–—]\s*([A-Z][a-z]{2,15})(?:\s+[A-Z][a-z]{1,15})?/gi,
    /\b([A-Z][a-z]{2,15})\s+[A-Z][a-z]{2,15}\s*,\s*(?:co-?founder|founder|owner)\b/g,
    /\b(?:hi|hello|hey),?\s*i['’]?m\s+([A-Z][a-z]{2,15})\b/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(fullText)) !== null) {
      const n = cleanCandidateFirstName(m[1]);
      if (n) return n;
    }
  }

  // 3. Personal business email prefix (e.g. ananya@brand.com or rohit.sharma@brand.com)
  if (primaryEmail && primaryEmail.includes('@')) {
    const local = primaryEmail.split('@')[0].toLowerCase();
    const token = local.split(/[._\-+]/)[0];
    if (
      token &&
      /^[a-z]{3,14}$/.test(token) &&
      !GENERIC_EMAIL_PREFIXES.has(local) &&
      !GENERIC_EMAIL_PREFIXES.has(token)
    ) {
      return token.charAt(0).toUpperCase() + token.slice(1);
    }
  }

  return '';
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
      (low.includes('contact') || low.includes('about') || low.includes('story') || low.includes('founder') || low.includes('privacy') || low.includes('terms')) &&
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

  // Always include common D2C / Shopify contact, story & policy paths (best sources for emails + founder names)
  const commonPaths = [
    '/contact',
    '/contact-us',
    '/pages/contact-us',
    '/pages/contact',
    '/pages/about-us',
    '/pages/our-story',
    '/about',
    '/about-us',
    '/our-story',
    '/policies/contact-information',
    '/policies/privacy-policy',
  ];
  for (const p of commonPaths) {
    subpageCandidates.add(`${base}${p}`);
  }

  // Technical, UX, brand, media & SEO/GEO audit signals matched to Kiks Studios' core services
  const auditSignals = [];
  if (!ogTitle || !ogImage) {
    auditSignals.push('Missing OpenGraph social preview cards (og:title / og:image) when links are shared');
  }
  if (!metaDesc) {
    auditSignals.push('Missing meta description tag — weakens Google SEO & AI search (ChatGPT/Perplexity) visibility');
  }
  if (!/application\/ld\+json/i.test(home.html)) {
    auditSignals.push('No structured JSON-LD schema markup detected (SEO & GEO visibility opportunity)');
  }
  if (home.ms > 2200) {
    auditSignals.push(`Slow initial page load (${home.ms}ms) — room for a faster custom Next.js/Framer web build`);
  }
  if (/wixstatic\.com|wix\.com/i.test(home.html)) {
    auditSignals.push('Built on a basic Wix template — strong opportunity for a custom Figma + Next.js/Framer website');
  } else if (/godaddy|wsimg\.com|carrd\.co|weebly\.com|blogspot\.com/i.test(home.html)) {
    auditSignals.push('Running on a basic DIY site builder — needs a proper custom brand website & identity polish');
  } else if (/wp-content\/themes/i.test(home.html)) {
    auditSignals.push('Running on a standard WordPress template — room for modern custom design, UI & faster performance');
  }

  // Detect vibe-coded / AI-generated website clues
  const vibeReasons = [];
  if (/lovable\.dev|lovable\.app|gptengineer|bolt\.new|v0\.dev|replit\.app|emergent\.sh/i.test(home.html + ' ' + base)) {
    vibeReasons.push('AI app-builder footprint (Lovable/Bolt/v0/Replit)');
  }
  if (/\.(vercel\.app|netlify\.app|framer\.website|github\.io)$/i.test(siteDomain)) {
    vibeReasons.push(`still hosted on a preview subdomain (${siteDomain})`);
  }
  if (/vite\s*\+\s*react|create next app|lovable app|lorem ipsum|your@email\.com/i.test(home.html)) {
    vibeReasons.push('default generator title or placeholder text left in the build');
  }
  if (/images\.unsplash\.com|images\.pexels\.com/i.test(home.html)) {
    vibeReasons.push('using stock Unsplash/Pexels placeholder imagery instead of real brand shoots');
  }
  const hasPurpleNeonGradient = /(?:from|via|to)-(?:purple|violet|indigo|fuchsia)-[4-6]00/i.test(home.html);
  const aiCopyHits = (home.html.match(/\b(revolutionize|elevate your|seamless experience|unlock the power|transform the way|cutting-edge|next-gen|reimagined)\b/gi) || []).length;
  if (hasPurpleNeonGradient && aiCopyHits >= 1) {
    vibeReasons.push('generic AI gradient Tailwind styling + boilerplate copy');
  } else if (aiCopyHits >= 3) {
    vibeReasons.push('heavy AI-boilerplate landing page copy');
  }
  if (vibeReasons.length > 0) {
    auditSignals.push(
      `VIBE-CODED SITE DETECTED (${vibeReasons.join('; ')}) — call out honestly that the site feels vibe coded and offer to design & build it properly`
    );
  }
  if (!socials.instagram) {
    auditSignals.push('No Instagram feed/link highlighted on homepage — strong opportunity for monthly reels & visual media support');
  }
  if (!/<video\b/i.test(home.html) && !/youtube\.com|vimeo\.com|reels/i.test(home.html)) {
    auditSignals.push('No campaign video or short-form reels showcased on homepage — opportunity for brand films & product shoots');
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
    auditSignals.push('Pre-launch waitlist stage — strong window for brand identity polish, custom launch website, and launch shoot/reels');
  }

  // Check if homepage already yielded a same-domain email; still crawl contact/about/story in parallel for better intel
  const targets = [...subpageCandidates].slice(0, 10);
  const subResults = await Promise.allSettled(targets.map((u) => fetchHtml(u, 6000)));

  let subText = '';
  for (const r of subResults) {
    if (r.status === 'fulfilled' && r.value) {
      rawEmailSources.push(r.value.html);
      const $s = cheerio.load(r.value.html);
      $s('a[href^="mailto:"]').each((_, el) => rawEmailSources.push($s(el).attr('href') || ''));
      $s('script, style, noscript, svg').remove();
      if (subText.length < 2200) {
        subText += ' ' + $s('body').text().replace(/\s+/g, ' ').trim().slice(0, 800);
      }
    }
  }

  const allRawHtml = rawEmailSources.join('\n');
  const fullVisible = `${bodyText}\n${subText}`;
  const isUsHint =
    !siteDomain.endsWith('.in') &&
    (/\b(united states|new york|los angeles|san francisco|brooklyn|austin|chicago|miami|california|texas|usd)\b/i.test(fullVisible) ||
      /\$\d/.test(bodyText));
  let emails = extractEmails(allRawHtml, siteDomain);
  const phones = extractPhones(allRawHtml, fullVisible, isUsHint);

  // If website hid emails behind JS/forms, search publicly indexed "@domain.com" addresses
  if (emails.length === 0) {
    emails = await findDomainEmailsOnWeb(siteDomain);
  }

  const founderName = extractFounderName(allRawHtml, `${bodyText}\n${subText}`, emails[0] || '');

  const combinedExcerpt = [
    title ? `Title: ${title}` : '',
    metaDesc ? `Meta: ${metaDesc}` : '',
    founderName ? `Detected Founder/Owner: ${founderName}` : '',
    headings.length ? `Headings: ${headings.slice(0, 10).join(' | ')}` : '',
    `Copy: ${bodyText.slice(0, 2200)}`,
    subText ? `Subpages: ${subText.slice(0, 1500)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const brandName = title ? title.split(/[|\-–—:·]/)[0].trim() : siteDomain;

  return {
    name: brandName.slice(0, 48),
    founder_name: founderName,
    title,
    metaDesc,
    stage,
    emails,
    primary_email: emails[0] || '',
    phones,
    primary_phone: phones[0] || '',
    socials,
    audit_signals: auditSignals,
    raw_excerpt: combinedExcerpt.slice(0, 4200),
  };
}
