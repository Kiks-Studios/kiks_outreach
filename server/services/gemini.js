const TONE_INSTRUCTIONS = {
  short: `Write a compelling, high-taste founder-to-founder email (120-150 words).
Structure for maximum readability (short 1-2 sentence paragraphs with clean line breaks):
1. Pattern-interrupt opener: reference ONE concrete detail, product, or positioning line directly from their website so they instantly know this isn't a mass blast.
2. Sharp insight: politely point out 1 real opportunity or gap from their live site audit findings and explain in plain English why fixing it matters for conversions or brand perception.
3. Tailored KiksStudios pitch: introduce KiksStudios LLP (Bengaluru — "one team, camera to code") with 3 crisp, scannable dash points tailored specifically to THIS brand's exact niche/stage (connecting shoots/reels, editorial web/brand sprints, and WhatsApp/AI automation to their real workflow).
4. Trust + low-friction close: mention direct execution + staged payments, and offer to send 2-3 quick custom ideas tailored to their brand (or hop on a quick 10-min call).`,

  visual: `Write a creative, visually compelling pitch (130-165 words) focused on lookbook shoots, drop films, monthly reels, packaging, and editorial web polish.
Lead with a genuine observation about their brand's aesthetic/products, highlight how keeping shoots, reels, and web craft under one Bengaluru studio eliminates slow vendor handoffs, include 3 crisp tailored dash points for their next campaign/drop, and close with an intriguing offer to share 2-3 creative concepts.`,

  tech: `Write a sharp, consultative pitch (130-165 words) leading with a real technical/UX audit finding from their website (e.g., missing OpenGraph preview cards on WhatsApp/IG shares, lack of WhatsApp lead/order automation, pre-launch site polish).
Explain the business impact honestly and respectfully, then show in 3 tailored dash points how KiksStudios LLP upgrades their web build + automates customer/waitlist flows with custom WhatsApp/AI agents—ending with a zero-pressure offer to send a quick teardown or chat for 10 mins.`,
};

/**
 * Use Gemini API to analyze a lead's USP and generate an engaging, scroll-stopping
 * personalized cold email + 3-day follow-up.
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

  const prompt = `You are writing an engaging, high-reply-rate outreach email on behalf of ${senderName}, Co-Founder of KiksStudios LLP (www.kiksstudios.com).
Your goal is to write an email so specific, sharp, and visually easy to scan that a busy founder actually stops and reads every line instead of archiving it.

OUR STUDIO PROFILE:
${studioProfile}

TARGET LEAD DATA:
- Brand Name: ${lead.name}
- Website: ${lead.website}
- Niche / City: ${lead.niche || 'D2C / Brand'} / ${lead.city || 'India'}
- Detected Stage: ${lead.stage || 'Live Brand'}
- Real Live Site Audit Findings:
${(lead.audit_signals || []).map((s) => `  * ${s}`).join('\n') || '  * None flagged'}
- Scraped Website Copy:
${(lead.raw_excerpt || '').slice(0, 3400)}

WRITING RULES:
1. Extract a crisp 1-2 sentence "usp_summary" explaining what this brand sells and its unique edge.
2. Write a 1 sentence "pitch_angle" explaining the strongest reason KiksStudios LLP fits them right now.
3. Write a natural, polished "subject" line in proper Title Case or Sentence Case (4-8 words, never all-lowercase, never spammy punctuation like "!!!" or "FREE"). Make it feel personal to ${lead.name}.
4. Write the cold email "body":
   - ${toneRule}
   - STRICT CAPITALIZATION & GRAMMAR: Use clean, professional capitalization throughout every sentence, greeting, brand name (e.g. KiksStudios LLP, WhatsApp, Instagram, Bengaluru), and sign-off. NEVER write in all-lowercase texting style.
   - Use generous whitespace (short paragraphs, max 2 lines each) so it looks effortless to read on both phone and desktop.
   - NEVER use robotic corporate clichés ("I hope this email finds you well", "I stumbled upon your website", "synergy", "take your brand to the next level", "revolutionize", "unlock your potential").
   - Sound like a sharp, polished young founder in Bengaluru writing peer-to-peer.
   - Sign off cleanly with exact capitalization as:
     Best,
     ${senderName}
     Co-Founder, KiksStudios LLP
     www.kiksstudios.com
5. Write a punchy 40-55 word "followup_body" in proper capitalization to send 3 days later in the same thread, offering a concrete mini-deliverable (like a 1-page visual/automation concept for their brand).

Return ONLY valid JSON with exact keys:
{
  "usp_summary": "...",
  "pitch_angle": "...",
  "subject": "...",
  "body": "...",
  "followup_body": "..."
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
          temperature: 0.78,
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

  const fixCaps = (text) =>
    String(text || '')
      .trim()
      .replace(/^([a-z])/, (_, c) => c.toUpperCase())
      .replace(/\bbest,/gi, 'Best,')
      .replace(/\bd bhumith\b/gi, senderName)
      .replace(/\bkiksstudios llp\b/gi, 'KiksStudios LLP')
      .replace(/\bkiksstudios\b/gi, 'KiksStudios')
      .replace(/\bwhatsapp\b/gi, 'WhatsApp')
      .replace(/\binstagram\b/gi, 'Instagram')
      .replace(/\bbengaluru\b/gi, 'Bengaluru');

  return {
    usp_summary: fixCaps(parsed.usp_summary),
    pitch_angle: fixCaps(parsed.pitch_angle),
    subject: fixCaps(parsed.subject),
    body: fixCaps(parsed.body),
    followup_body: fixCaps(parsed.followup_body),
    used_ai: true,
  };
}

function buildFallbackPitch({ lead, senderName, tone }) {
  const brand = lead.name || lead.domain;
  const firstAudit = (lead.audit_signals || [])[0] || '';
  const auditHook = firstAudit
    ? `One honest detail I spotted while browsing ${lead.domain}: ${firstAudit.charAt(0).toLowerCase() + firstAudit.slice(1)}. Fixing small friction points like that usually pays off immediately when buyers share links or land from Instagram.`
    : `Checking out ${lead.domain}, you’ve got a strong product direction—and pairing that with faster, tighter launch execution can make every upcoming drop hit much harder.`;

  const angleLine =
    tone === 'visual'
      ? 'shoots, campaign reels, and brand polish'
      : tone === 'tech'
        ? 'editorial web builds and WhatsApp AI automation'
        : 'shoots, web craft, and WhatsApp AI automation';

  return {
    usp_summary: `${brand} (${lead.stage || 'Brand'}) — add your Gemini API key in Settings for deep AI USP extraction from scraped copy.`,
    pitch_angle: firstAudit
      ? `Lead with real site audit observation (${firstAudit}) + KiksStudios' one-team camera-to-code pitch.`
      : `Pitch KiksStudios LLP's unified Bengaluru execution (${angleLine}) without vendor handoffs.`,
    subject: `Quick idea for ${brand}'s next launch`,
    body: `Hi ${brand} team,\n\nSpent a few minutes exploring ${lead.domain}—really liked the direction you’re building with ${brand}.\n\n${auditHook}\n\nI’m ${senderName}, Co-Founder at KiksStudios LLP (www.kiksstudios.com) here in Bengaluru. Instead of making brands juggle separate agencies, we run everything with one small team—camera to code:\n- Shoots & Reels: Fast-turnaround lookbook stills, films, and monthly reels.\n- Brand & Web Craft: Custom editorial storefronts, drop pages, and 2-week brand sprints.\n- WhatsApp & AI Automation: Agents that handle sizing, waitlist, and order queries 24/7.\n\nNo agency handoffs—the people you talk to are the ones building, and you pay in stages.\n\nWant me to send over 2–3 quick tailored ideas for ${brand}, or open to a 10-min chat this week?\n\nBest,\n${senderName}\nCo-Founder, KiksStudios LLP\nwww.kiksstudios.com`,
    followup_body: `Hi ${brand} team,\n\nBumping this once in case it got buried in the week. Happy to put together a quick 1-page visual + WhatsApp automation concept tailored to ${lead.domain}—zero strings attached. Should I send it across?\n\nBest,\n${senderName}`,
    used_ai: false,
  };
}
