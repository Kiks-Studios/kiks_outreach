import * as cheerio from 'cheerio';

const BLOCKED_DOMAINS = [
  'instagram.com',
  'facebook.com',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'youtube.com',
  'pinterest.com',
  'reddit.com',
  'quora.com',
  'wikipedia.org',
  'amazon.in',
  'amazon.com',
  'flipkart.com',
  'myntra.com',
  'nykaa.com',
  'ajio.com',
  'meesho.com',
  'justdial.com',
  'indiamart.com',
  'sulekha.com',
  'clutch.co',
  'goodfirms.co',
  'crunchbase.com',
  'tracxn.com',
  'yourstory.com',
  'inc42.com',
  'entrackr.com',
  'medium.com',
  'forbes.com',
  'vogue.in',
  'gqindia.com',
  'lbb.in',
  'tripadvisor.com',
  'zomato.com',
  'swiggy.com',
  'google.com',
  'duckduckgo.com',
  'd2cstory.com',
  'd2cbazaar.com',
  'd2cecommerce.in',
  'indianretailer.com',
  'startuppedia.in',
  'startuptalky.com',
  'economictimes.indiatimes.com',
  'livemint.com',
  'moneycontrol.com',
  'businessinsider.in',
  'shopify.com',
  'wix.com',
  'behance.net',
  'dribbble.com',
  'fiverr.com',
  'upwork.com',
  'microsoft.com',
  'apple.com',
  'play.google.com',
  'whatsapp.com',
  'linktr.ee',
];

const LISTICLE_TITLE_RE = /\b(top\s+\d+|best\s+\d+|list\s+of|directory|brands\s+in\s+india|how\s+to\s+start|services\s+in\s+bangalore|agency|agencies|manufacturers)\b/i;

export function normalizeWebsite(rawUrl) {
  try {
    const withProto = /^https?:\/\//i.test(rawUrl.trim())
      ? rawUrl.trim()
      : `https://${rawUrl.trim()}`;
    const u = new URL(withProto);
    const domain = u.hostname.replace(/^www\./i, '').toLowerCase();
    return {
      website: `${u.protocol}//${u.hostname}`,
      domain,
    };
  } catch {
    return null;
  }
}

function isBlocked(domain) {
  return BLOCKED_DOMAINS.some((b) => domain === b || domain.endsWith(`.${b}`));
}

function cleanTitleToBrand(title, domain) {
  if (!title) return domain.split('.')[0];
  const primary = title.split(/[|\-–—:·]/)[0].trim();
  if (primary.length >= 2 && primary.length <= 42) return primary;
  const fallback = domain.split('.')[0];
  return fallback.charAt(0).toUpperCase() + fallback.slice(1);
}

/**
 * Early-stage ICP query variations designed to surface emerging brands,
 * new founders, template/basic sites, and local businesses needing web + media + AI.
 */
export function buildEarlyStageQueries(baseNiche, city = '') {
  const n = (baseNiche || 'new clothing brand').trim();
  const c = (city || 'Bengaluru').trim();
  return [
    `homegrown ${n} ${c} shop`,
    `independent ${n} label ${c} store`,
    `new ${n} startup ${c} founder`,
    `boutique ${n} ${c} online store`,
    `small business ${n} ${c} contact`,
    `emerging ${n} india shop online`,
    `local ${n} studio ${c} whatsapp`,
    `d2c ${n} india brand store`,
  ];
}

/**
 * Discover potential early-stage leads via Serper (if configured) or DuckDuckGo HTML fallback.
 * Supports queryIndex rotation so continuous Autopilot finds fresh leads every round.
 */
export async function discoverLeads({
  query,
  city = '',
  limit = 8,
  serperApiKey = '',
  queryIndex = 0,
}) {
  const variations = buildEarlyStageQueries(query, city);
  const pickedQuery = variations[queryIndex % variations.length];
  let rawResults = [];

  if (serperApiKey) {
    rawResults = await searchViaSerper(pickedQuery, serperApiKey, Math.min(limit * 3, 25));
  } else {
    rawResults = await searchViaDuckDuckGo(pickedQuery, Math.min(limit * 4, 30));
    if (rawResults.length === 0) {
      const fallbackQ = `${(query || 'new clothing brand').trim()} ${(city || 'Bengaluru').trim()} store`;
      rawResults = await searchViaDuckDuckGo(fallbackQ, Math.min(limit * 4, 30));
    }
  }

  const seen = new Set();
  const leads = [];

  for (const item of rawResults) {
    if (LISTICLE_TITLE_RE.test(item.title || '')) continue;
    const norm = normalizeWebsite(item.url);
    if (!norm || isBlocked(norm.domain) || seen.has(norm.domain)) continue;
    seen.add(norm.domain);
    leads.push({
      name: cleanTitleToBrand(item.title, norm.domain),
      website: norm.website,
      domain: norm.domain,
      snippet: item.snippet || '',
      searchQuery: pickedQuery,
    });
    if (leads.length >= limit) break;
  }

  return leads;
}

async function searchViaSerper(q, apiKey, num) {
  const res = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ q, num, gl: 'in' }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Serper search failed (${res.status})`);
  }
  const data = await res.json();
  return (data.organic || []).map((r) => ({
    title: r.title || '',
    url: r.link || '',
    snippet: r.snippet || '',
  }));
}

async function searchViaDuckDuckGo(q, max) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Search request failed (${res.status})`);
  }
  const html = await res.text();
  const $ = cheerio.load(html);
  const results = [];

  $('.result').each((_, el) => {
    if (results.length >= max) return;
    const anchor = $(el).find('a.result__a');
    let href = anchor.attr('href') || '';
    const title = anchor.text().trim();
    const snippet = $(el).find('.result__snippet').text().trim();

    if (href.includes('uddg=')) {
      try {
        const parsed = new URL(href.startsWith('http') ? href : `https:${href}`);
        href = decodeURIComponent(parsed.searchParams.get('uddg') || href);
      } catch {
        // keep original
      }
    }
    if (href.startsWith('http')) {
      results.push({ title, url: href, snippet });
    }
  });

  return results;
}
