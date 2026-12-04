const TONE_INSTRUCTIONS = {
  short: `Write a natural, human founder-to-founder email (95-130 words) that reads like Bhumith actually typed it himself, not an AI sales template.
Structure:
1. Natural opener: mention one genuine thing you noticed on their website in plain, everyday words (no over-the-top flattery or marketing buzzwords).
2. One honest observation: point out 1 simple, real gap from their site (like a template layout, slow load, missing shoots/reels, or SEO/Google & AI search visibility) the way a helpful peer would mention it.
3. Brief, grounded intro to Kiks Studios (www.kiksstudios.com): explain in 2-3 clean lines what we actually do that fits them (custom websites designed in Figma & built in Next.js/Framer, on-site shoots & monthly reels, 2-week brand/packaging sprints, built-in SEO & GEO — only mention workflow/AI automation briefly if truly relevant). Mention they can start with just one piece, pay in stages, and keep all files/code.
4. Casual, zero-pressure close: ask a simple, human question (like "Are you guys already sorted on this, or worth a quick chat this week?"). NEVER use "Would you be open to..." or "Here is how we could partner".`,

  visual: `Write a natural, human founder email (105-140 words) centered on Kiks Studios' photo/video shoots, monthly reels (8-12/month), and 2-week brand & packaging sprints.
Start with one genuine detail about their products/aesthetic, mention in plain language how having one small team handle shoots, reels, and the website saves chasing multiple vendors, and end with a simple, human question instead of a salesy CTA.`,

  tech: `Write a natural, peer-to-peer founder email (105-140 words) leading with one concrete website, speed, or SEO/GEO observation from their live site.
Keep it respectful and matter-of-fact (never lecturing), briefly explain how Kiks Studios designs in Figma and builds fast custom Next.js/Framer sites with Google SEO & AI search (ChatGPT/Perplexity) built in, and close with a simple, low-pressure question.`,
};

/**
 * Use Gemini API to analyze a lead's USP and generate genuinely human-sounding
 * cold emails, WhatsApp texts, and 3-day follow-ups grounded in Kiks Studios' core services.
 */
export async function generatePitchWithGemini({
  lead,
  studioProfile,
  senderName = 'D Bhumith',
  tone = 'short',
  apiKey = '',
  model = 'gemini-3.5-flash-lite',
}) {
  if (!apiKey) {
    return buildFallbackPitch({ lead, senderName, tone });
  }

  const toneRule = TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.short;

  const isUsClient = /\b(usa|u\.s\.a|united states|us|new york|nyc|brooklyn|los angeles|san francisco|austin|miami|chicago|seattle|boston|denver|california|texas)\b/i.test(
    `${lead.city || ''} ${(lead.raw_excerpt || '').slice(0, 800)}`
  );

  const locationPitchRule = isUsClient
    ? `- US / INTERNATIONAL CLIENT RULE: This brand is in the United States. Do NOT pitch in-person on-site Bengaluru shoots! Focus on Kiks Studios' remote-ready services for US brands: custom Figma + Next.js/Framer websites & web apps, 2-week Brand Identity & Packaging sprints, built-in Google SEO & AI Search (GEO for ChatGPT/Perplexity), and remote short-form video editing / motion graphics / AI workflow automation.`
    : `- INDIA / BENGALURU CLIENT RULE: Focus on Kiks Studios' core services: custom Figma + Next.js/Framer websites, on-site photo/video shoots & monthly reels (8-12/month), 2-week Brand Identity & Packaging sprints, and built-in SEO & GEO.`;

  const prompt = `You are writing on behalf of ${senderName}, Co-Founder of Kiks Studios (www.kiksstudios.com).
Your #1 priority is making every message sound 100% HUMAN-WRITTEN — like a real, grounded 20-something studio founder messaging another founder directly. It must NOT read like a cold-outreach template or AI-generated sales pitch.

OUR STUDIO PROFILE (FROM WWW.KIKSSTUDIOS.COM):
${studioProfile}

TARGET LEAD DATA:
- Brand / Company Name: ${lead.name}
- Detected Owner / Founder Name: ${lead.founder_name || 'Not detected yet — check scraped copy or personal email carefully!'}
- Contact Email: ${lead.primary_email || 'None'}
- Website: ${lead.website}
- Niche / City: ${lead.niche || 'D2C / Brand'} / ${lead.city || 'Global'}
- Detected Stage: ${lead.stage || 'Live Brand'}
- Real Live Site Audit Findings:
${(lead.audit_signals || []).map((s) => `  * ${s}`).join('\n') || '  * None flagged'}
- Scraped Website Copy:
${(lead.raw_excerpt || '').slice(0, 3600)}

LOCATION-SPECIFIC SERVICE FOCUS:
${locationPitchRule}

IDEAL CLIENT PROFILE (ICP) TO QUALIFY:
- HIGH FIT (score 70-100): Early-stage or growing brands, new D2C labels, startups, boutiques, cafes, studios, event organizers, or founders who are just starting out, have a basic/template/unfinished/pre-launch website, need photo/video shoots & monthly reels, need branding/packaging, or have weak SEO/GEO.
- MEDIUM FIT (score 50-69): Established small/mid-size brand that still has clear opportunities for a custom website upgrade, ongoing monthly reels/media shoots, brand refresh, or SEO/GEO.
- LOW FIT / DISQUALIFY (score 0-49): News sites, magazines, blogs, D2C directories/listicles, competing web/marketing/design agencies, marketplaces, or massive enterprises that clearly don't hire boutique studios.

STRICT GREETING & PERSONALIZATION HIERARCHY (CRITICAL — FOLLOW IN EXACT ORDER FOR ALL 4 MESSAGES: EMAIL, EMAIL FOLLOW-UP, WHATSAPP DM, AND WHATSAPP FOLLOW-UP):
1. PRIORITY 1 — OWNER / FOUNDER FIRST NAME ONLY: Check "Detected Owner / Founder Name", the scraped About/Story copy, and the Contact Email (e.g. ananya@brand.com -> Ananya). If you know the owner or founder's first name, address them ONLY by their first name (e.g. "Hey Ananya," or "Hi Rohan,"). NEVER say "Hello team" or "Hey team" when you know their name.
2. PRIORITY 2 — COMPANY / BRAND NAME ONLY (NO "team"): If and ONLY if no owner/founder name is found anywhere, address them directly by their clean company/brand name WITHOUT adding the word "team" (e.g. "Hey UniqYou," or "Hi Buna Studio,").
3. PRIORITY 3 — LAST RESORT ONLY: Use "Hey team," ONLY in the rarest case where neither an owner name nor a real brand/company name is usable (for example if the brand name is just a generic phrase like "Home" or "Shop").

VIBE-CODED WEBSITE CHECK (IMPORTANT):
- Carefully analyze the Real Live Site Audit Findings and Scraped Website Copy to judge whether their website looks "vibe coded" / AI-generated / generic DIY template (e.g., VIBE-CODED SITE DETECTED flag, Lovable/Bolt/v0/Replit/preview build, stock Unsplash photos, generic AI hype copy, Wix/Carrd/basic landing page, or unfinished waitlist template).
- IF the website genuinely looks vibe coded or generic: call it out directly yet respectfully in BOTH the WhatsApp text and Cold Email! Say something natural and honest like "honestly the product looks cool, though the website feels pretty vibe coded right now and we could build it in a much cleaner, custom way" (or similar natural wording that fits the brand). Keep it friendly founder-to-founder, never rude.
- IF the website already looks like a real, polished custom storefront (no vibe-coded signs): do NOT falsely call it vibe coded; focus on their real gaps (shoots/monthly reels, brand refresh, SEO & GEO, speed, etc.) instead.

STRICT ANTI-AI & HUMAN-VOICE RULES (CRITICAL):
- NEVER use em-dashes ("—") or en-dashes ("–") anywhere in WhatsApp texts, and avoid them in emails too. Use normal commas and periods like real people type.
- BANNED COLD-OUTREACH CLICHÉS (NEVER USE ANY OF THESE):
  * "I hope this email finds you well" / "I stumbled upon" / "I spotted your"
  * "We help [X] brands do [Y]" (biggest cold-text giveaway!)
  * "Would you be open to..." / "Here is how we could partner" / "gearing up for"
  * "elevate" / "synergy" / "take your brand to the next level" / "digital presence" / "seamless" / "compelling" / "tailored concepts" / "zero strings attached" / "no pressure at all"
  * Over-excited exclamation marks ("Hi Team! Loved your concept!") — use at most 0 or 1 exclamation mark total.
- SERVICE FOCUS: Keep 80%+ focused on Kiks Studios' core pillars from www.kiksstudios.com (custom websites in Figma + Next.js/Framer, photo/video shoots & monthly reels, 2-week brand & packaging sprints, and built-in SEO & GEO). NEVER make WhatsApp automation the main topic, hook, or CTA.
- CAPITALIZATION: Keep clean, normal sentence capitalization (never sloppy all-lowercase, never robotic Title Case inside sentences).

OUTPUT INSTRUCTIONS:
1. "founder_name": The owner/founder's first name ONLY if clearly found in the detected field, scraped text, or personal email (e.g. "Ananya"); otherwise empty string "".
2. "fit_score" (0-100 integer) and 1-sentence "fit_reason".
3. "usp_summary" (1-2 crisp sentences on what the brand makes/sells).
4. "pitch_angle" (1 sentence on the strongest Kiks Studios service fit for them).
5. "subject": Natural 3-6 word subject line that looks like a real person emailed them (e.g. "Quick question about ${lead.name}", "${lead.name} website + shoots", "Note on ${lead.name}"). No hype, no colon formulas.
6. "body" (Cold Email):
   - Start with the EXACT Priority 1/2/3 greeting ("Hey [OwnerFirstName]," -> else "Hey [CompanyName]," -> last resort "Hey team,").
   - ${toneRule}
   - Short paragraphs (1-2 sentences each). No robotic bullet-point essays — if listing 2-3 services, weave them cleanly or use brief plain lines.
   - Sign off cleanly as:
     Best,
     ${senderName}
     Kiks Studios
     www.kiksstudios.com
7. "followup_body" (3-Day Email Follow-Up, 30-45 words):
   - Start with the SAME Priority 1/2/3 greeting ("Hey [OwnerFirstName]," -> else "Hey [CompanyName],").
   - Sound like a normal person replying in the same thread 3 days later. Short, polite, zero sales pitch.
8. "whatsapp_message" (30-50 words MAX — MUST READ LIKE A REAL WHATSAPP TEXT, NOT A COLD PITCH):
   - Imagine Bhumith typing this on his phone in 15 seconds.
   - Start with the EXACT Priority 1/2/3 greeting ("Hey [OwnerFirstName]," -> else "Hey [CompanyName],"). NEVER say "Hey team," or "Hi [Brand] team," when you have the owner name or company name!
   - Mention ONE specific, genuine thing you saw on their site. If the site shows vibe-coded / AI-template signs, mention it casually right here (e.g. "your product looks solid, though honestly the website looks a bit vibe coded right now and we can build it in a much cleaner way").
   - Introduce yourself simply in one short line ("I'm Bhumith from Kiks Studios (www.kiksstudios.com). We do shoots, branding, and custom websites for growing brands.").
   - End with a simple, natural human question like "Are you guys already sorted on your website and shoots, or still looking for help with that?" or "Are you planning any shoots or site updates for the next drop?"
   - NO bullet points, NO em-dashes, NO "We help D2C brands...", NO "Would you be open to...".
9. "whatsapp_followup" (18-30 words MAX — 3-day follow-up text):
   - Start with the SAME Priority 1/2/3 greeting ("Hey [OwnerFirstName]," -> else "Hey [CompanyName],").
   - Super natural, human 1-2 line nudge.

Return ONLY valid JSON with exact keys:
{
  "founder_name": "",
  "fit_score": 82,
  "fit_reason": "...",
  "usp_summary": "...",
  "pitch_angle": "...",
  "subject": "...",
  "body": "...",
  "followup_body": "...",
  "whatsapp_message": "...",
  "whatsapp_followup": "..."
}`;

  async function callModel(targetModel) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      targetModel
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    return fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.72,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(25000),
    });
  }

  let res = await callModel(model);

  if (res.status === 404 && model !== 'gemini-3.5-flash-lite') {
    res = await callModel('gemini-3.5-flash-lite');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 260)}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*|\s*```$/g, '').trim();
  const parsed = JSON.parse(cleaned);

  const fixCaps = (text, stripEmDash = false) => {
    let out = String(text || '')
      .trim()
      .replace(/^([a-z])/, (_, c) => c.toUpperCase())
      .replace(/\bbest,/gi, 'Best,')
      .replace(/\bd bhumith\b/gi, senderName)
      .replace(/\bkiksstudios llp\b/gi, 'Kiks Studios')
      .replace(/\bkiks studios\b/gi, 'Kiks Studios')
      .replace(/(?<!www\.)\bkiksstudios\b(?!\.com)/gi, 'Kiks Studios')
      .replace(/www\.kiksstudios\.com/gi, 'www.kiksstudios.com')
      .replace(/\bwhatsapp\b/gi, 'WhatsApp')
      .replace(/\binstagram\b/gi, 'Instagram')
      .replace(/\bbengaluru\b/gi, 'Bengaluru');
    if (stripEmDash) {
      out = out
        .replace(/\s*[—–]\s*/g, ', ')
        .replace(/,\s*,/g, ',');
    }
    return out;
  };

  const detectedFounder = String(parsed.founder_name || lead.founder_name || '')
    .trim()
    .split(/\s+/)[0]
    ?.replace(/[^a-zA-Z]/g, '') || '';
  const cleanFounder =
    detectedFounder.length >= 3 && !/^(team|founder|owner|admin|hello|none|unknown|null)$/i.test(detectedFounder)
      ? detectedFounder.charAt(0).toUpperCase() + detectedFounder.slice(1).toLowerCase()
      : '';

  const cleanBrand =
    lead.name &&
    !/^(home|welcome|shop|store|official|sustainable fashion brand)$/i.test(lead.name.trim())
      ? lead.name.trim()
      : '';
  const preferredGreetingName = cleanFounder || cleanBrand || '';

  const enforceGreeting = (text) => {
    if (!preferredGreetingName) return text;
    return String(text || '')
      .replace(/^(Hey|Hi|Hello)\s+team\b/i, `$1 ${preferredGreetingName}`)
      .replace(/^(Hey|Hi|Hello)\s+[^,\n!]{1,40}\s+team\b/i, `$1 ${preferredGreetingName}`);
  };

  const rawScore = Number(parsed.fit_score);
  const fitScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 70;
  const fallbackWaFu = preferredGreetingName
    ? `Hey ${preferredGreetingName}, just checking in on my text from a few days ago in case you missed it. Let me know if you ever need a hand with shoots or the website.`
    : `Hey team, just checking in on my text from a few days ago in case you missed it. Let me know if you ever need a hand with shoots or the website.`;

  return {
    founder_name: cleanFounder,
    fit_score: fitScore,
    fit_reason: fixCaps(parsed.fit_reason || 'Evaluated by Gemini ICP filter.'),
    usp_summary: fixCaps(parsed.usp_summary),
    pitch_angle: fixCaps(parsed.pitch_angle),
    subject: fixCaps(parsed.subject, true),
    body: enforceGreeting(fixCaps(parsed.body, true)),
    followup_body: enforceGreeting(fixCaps(parsed.followup_body, true)),
    whatsapp_message: enforceGreeting(fixCaps(parsed.whatsapp_message, true)),
    whatsapp_followup: enforceGreeting(fixCaps(parsed.whatsapp_followup || fallbackWaFu, true)),
    used_ai: true,
  };
}

function buildFallbackPitch({ lead, senderName, tone }) {
  const brand = lead.name || lead.domain;
  const founder = String(lead.founder_name || '').trim().split(/\s+/)[0] || '';
  const greetTarget = founder || (brand && brand.length <= 36 ? brand : 'team');
  const signals = lead.audit_signals || [];
  const firstAudit = signals[0] || '';
  const score = Math.min(95, 50 + signals.length * 14);
  const auditHook = firstAudit
    ? `One small thing I noticed on ${lead.domain} is ${firstAudit.charAt(0).toLowerCase() + firstAudit.slice(1)}.`
    : `Really liked the product direction you are building on ${lead.domain}.`;

  const angleLine =
    tone === 'visual'
      ? 'shoots, monthly reels, and brand sprints'
      : tone === 'tech'
        ? 'custom Figma + Next.js/Framer websites with built-in SEO & GEO'
        : 'branding, custom websites, and photo/video shoots';

  return {
    founder_name: founder,
    fit_score: score,
    fit_reason:
      signals.length > 0
        ? `Detected ${signals.length} website, brand, media, or SEO/GEO opportunities (${firstAudit}).`
        : 'Add your Gemini API key in Settings for deeper AI ICP qualification.',
    usp_summary: `${brand} (${lead.stage || 'Brand'}) — add your Gemini API key in Settings for deep AI USP extraction from scraped copy.`,
    pitch_angle: firstAudit
      ? `Lead with real site audit observation (${firstAudit}) + Kiks Studios' one-team execution (${angleLine}).`
      : `Pitch Kiks Studios' unified studio execution (${angleLine}) without agency handoffs.`,
    subject: `Quick question about ${brand}`,
    body: `Hi ${greetTarget},\n\nSpent a few minutes on ${lead.domain} earlier and really liked what you are putting together. ${auditHook}\n\nI'm ${senderName} from Kiks Studios (www.kiksstudios.com). We are a small studio handling branding, custom websites (Figma + Next.js/Framer with SEO & GEO built in), and monthly photo/video shoots under one team, so you don't have to chase different vendors. You can start with just one piece, pay in stages, and keep all the files and code.\n\nAre you guys already sorted on your website and upcoming shoots, or worth a quick 10-minute chat this week?\n\nBest,\n${senderName}\nKiks Studios\nwww.kiksstudios.com`,
    followup_body: `Hi ${greetTarget},\n\nJust bumping this in case it got buried this week. Happy to share a couple of quick notes on ${lead.domain} or your upcoming content if that is useful. Otherwise totally fine, wishing you guys a great month.\n\nBest,\n${senderName}`,
    whatsapp_message: `Hey ${greetTarget}, checked out ${lead.domain} earlier and really liked what you are building with ${brand}. I'm ${senderName} from Kiks Studios (www.kiksstudios.com). We do shoots, branding, and custom websites for growing brands. Are you guys already sorted on your site and content, or still looking for help with that?`,
    whatsapp_followup: `Hey ${greetTarget}, just checking in on my text from a few days ago in case you missed it. Let me know if you ever need a hand with shoots or the website.`,
    used_ai: false,
  };
}
