function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function callGeminiJson(prompt, apiKey, model = 'gemini-3.5-flash-lite') {
  if (!apiKey) return null;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.55, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim());
}

/**
 * Generates a bespoke 1-page Brand & Website Teardown tailored to the lead
 * grounded in Kiks Studios' actual services from www.kiksstudios.com.
 */
export async function generateTeardown({ lead, settings }) {
  const prompt = `Create a sharp, founder-friendly 1-page Brand & Website Teardown from Kiks Studios (www.kiksstudios.com) for "${lead.name}" (${lead.website}).

KIKS STUDIOS PROFILE:
${settings.studio_profile}

LEAD INTEL:
- Brand: ${lead.name} | Owner: ${lead.founder_name || 'Founder'} | City: ${lead.city || 'Global'}
- Stage: ${lead.stage || 'Growing Brand'}
- USP: ${lead.usp_summary || ''}
- Live Audit Findings:
${(lead.audit_signals || []).map((s) => `  * ${s}`).join('\n') || '  * General web/brand/content polish'}
- Website Copy Excerpt:
${(lead.raw_excerpt || '').slice(0, 2200)}

Return ONLY valid JSON:
{
  "headline": "Sharp 6-10 word editorial headline for ${lead.name}",
  "executive_take": "2-3 sentences praising what is already working and where the biggest growth unlock is.",
  "gaps": [
    { "title": "Gap 1", "impact": "Why it costs trust or conversions", "fix": "Concrete Kiks Studios fix" },
    { "title": "Gap 2", "impact": "...", "fix": "..." },
    { "title": "Gap 3", "impact": "...", "fix": "..." }
  ],
  "recommended_sprint": {
    "title": "Recommended Starting Scope (e.g. 2-Week Brand + Custom Next.js Site Sprint)",
    "timeline": "2-3 weeks",
    "deliverables": ["Deliverable 1", "Deliverable 2", "Deliverable 3", "Deliverable 4"]
  }
}`;

  try {
    const ai = await callGeminiJson(prompt, settings.gemini_api_key, settings.gemini_model);
    if (ai && ai.headline && Array.isArray(ai.gaps)) {
      return { ...ai, generated_at: new Date().toISOString() };
    }
  } catch {
    // fallback below
  }

  return {
    headline: `Quick Brand & Website Teardown for ${lead.name}`,
    executive_take: `${lead.name} already has a strong product direction. Tightening the website craft, visual content cadence, and search foundations (SEO + GEO) can lift trust and conversions right away.`,
    gaps: (lead.audit_signals || []).slice(0, 3).map((sig, i) => ({
      title: `Priority Fix #${i + 1}`,
      impact: sig,
      fix: 'Design & ship a clean, custom upgrade in Figma + Next.js/Framer with built-in SEO & GEO.',
    })),
    recommended_sprint: {
      title: 'Kiks Studios Launch Sprint (Book One Piece or Full Stack)',
      timeline: '2–3 weeks',
      deliverables: [
        'Custom Figma design + Next.js/Framer build (full repo handover)',
        'Built-in Google SEO + ChatGPT/Perplexity GEO structure',
        'Visual brand polish & social/reel launch kit',
      ],
    },
    generated_at: new Date().toISOString(),
  };
}

/**
 * Generates a structured Kiks Studios Scope & Staged-Payment Proposal from call notes.
 */
export async function generateProposal({ lead, callNotes = '', budgetHint = '', currency = 'INR', settings }) {
  const prompt = `Draft a crisp, clean, trustworthy client proposal from Kiks Studios (www.kiksstudios.com) for "${lead.name}" (${lead.website}).

KIKS STUDIOS TERMS & HOW WE WORK:
- One small founder-led team (camera to code — the people on the call build the work)
- 2-week brand sprints, staged payments (client sees work before next milestone), client owns 100% of files, assets, and source repo.
- Currency: ${currency} ${budgetHint ? `(Estimated total budget: ${budgetHint})` : '(Provide realistic studio pricing range in ' + currency + ')'}

CALL NOTES FROM FOUNDER:
${callNotes || lead.call_notes || `Website upgrade, brand polish, and visual content for ${lead.name}`}

LEAD CONTEXT:
- Brand: ${lead.name} | Owner: ${lead.founder_name || 'Founder'} | City: ${lead.city || 'India'}
- Audit Findings: ${(lead.audit_signals || []).join('; ')}

Return ONLY valid JSON:
{
  "title": "Proposal title for ${lead.name}",
  "summary": "2-3 sentence scope summary tailored to the call notes.",
  "scope_items": [
    { "pillar": "Websites & Apps", "deliverables": ["..."], "timeline": "Week 1-2" }
  ],
  "total_investment": "${currency === 'USD' ? '$2,500' : '₹85,000'}",
  "milestones": [
    { "stage": "Milestone 1 — Kickoff & Direction (50%)", "amount": "...", "trigger": "On kickoff" },
    { "stage": "Milestone 2 — Final Delivery & Handover (50%)", "amount": "...", "trigger": "Before live launch & repo transfer" }
  ],
  "ownership_note": "You own 100% of all design files, graded footage, credentials, and source code at handover."
}`;

  try {
    const ai = await callGeminiJson(prompt, settings.gemini_api_key, settings.gemini_model);
    if (ai && ai.title && Array.isArray(ai.scope_items)) {
      return { ...ai, currency, generated_at: new Date().toISOString() };
    }
  } catch {
    // fallback below
  }

  const total = budgetHint || (currency === 'USD' ? '$2,500' : '₹80,000');
  return {
    title: `Kiks Studios × ${lead.name} — Project Scope & Quote`,
    summary:
      callNotes ||
      `End-to-end creative and technical execution for ${lead.name} — designed, built, and handed over by one dedicated Kiks Studios team.`,
    scope_items: [
      {
        pillar: 'Brand & Web Craft',
        deliverables: [
          'Custom UI/UX design in Figma tailored to the brand',
          'Fast responsive build in Next.js or Framer with full code handover',
          'Built-in SEO + GEO (schema, metadata, sitemaps, llms.txt)',
        ],
        timeline: 'Weeks 1–2',
      },
      {
        pillar: 'Media & Launch Content',
        deliverables: [
          'Campaign visuals / edited launch reels ready to post',
          'Social kit & visual guidelines for consistent posting',
        ],
        timeline: 'Weeks 2–3',
      },
    ],
    total_investment: total,
    milestones: [
      { stage: 'Milestone 1 — Kickoff & Design Approval (50%)', amount: `50% of ${total}`, trigger: 'Project kickoff' },
      { stage: 'Milestone 2 — Live Launch & Full Handover (50%)', amount: `50% of ${total}`, trigger: 'Final approval & repo handover' },
    ],
    ownership_note: 'You own 100% of all source files, design assets, footage, and repositories upon handover.',
    currency,
    generated_at: new Date().toISOString(),
  };
}

/** Renders either a Teardown or Proposal as a minimalist, printable Kiks Studios HTML document */
export function renderKiksDocumentHtml({ type, lead, doc, settings }) {
  const calUrl = escapeHtml(settings.cal_booking_url || 'https://cal.com/shivansh-life/15min');
  const sender = escapeHtml(settings.sender_name || 'D Bhumith');
  const isProposal = type === 'proposal';
  const pageTitle = isProposal ? doc.title || `Proposal — ${lead.name}` : doc.headline || `Teardown — ${lead.name}`;

  const bodyHtml = isProposal
    ? `
      <p class="lead">${escapeHtml(doc.summary)}</p>
      <h2>Scope &amp; Deliverables</h2>
      <div class="grid">
        ${(doc.scope_items || [])
          .map(
            (s) => `
          <div class="box">
            <div class="box-head"><strong>${escapeHtml(s.pillar)}</strong><span>${escapeHtml(s.timeline)}</span></div>
            <ul>${(s.deliverables || []).map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>
          </div>`
          )
          .join('')}
      </div>
      <h2>Investment &amp; Staged Payments — ${escapeHtml(doc.total_investment)}</h2>
      <div class="grid">
        ${(doc.milestones || [])
          .map(
            (m) => `
          <div class="box">
            <div class="box-head"><strong>${escapeHtml(m.stage)}</strong><span>${escapeHtml(m.amount)}</span></div>
            <div class="muted">${escapeHtml(m.trigger)}</div>
          </div>`
          )
          .join('')}
      </div>
      <div class="note">${escapeHtml(doc.ownership_note || 'You own 100% of all files and source code at handover.')}</div>
    `
    : `
      <p class="lead">${escapeHtml(doc.executive_take)}</p>
      <h2>Key Opportunities Spotted on ${escapeHtml(lead.domain)}</h2>
      <div class="grid">
        ${(doc.gaps || [])
          .map(
            (g) => `
          <div class="box">
            <strong>${escapeHtml(g.title)}</strong>
            <div class="muted" style="margin-top:6px">${escapeHtml(g.impact)}</div>
            <div class="fix">Kiks Fix: ${escapeHtml(g.fix)}</div>
          </div>`
          )
          .join('')}
      </div>
      ${
        doc.recommended_sprint
          ? `
        <h2>${escapeHtml(doc.recommended_sprint.title)} (${escapeHtml(doc.recommended_sprint.timeline)})</h2>
        <div class="box">
          <ul>${(doc.recommended_sprint.deliverables || []).map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>
        </div>`
          : ''
      }
    `;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(pageTitle)} | Kiks Studios</title>
<style>
  body { margin: 0; background: #09090b; color: #f4f4f5; font-family: Inter, system-ui, sans-serif; line-height: 1.55; }
  .wrap { max-width: 780px; margin: 0 auto; padding: 48px 24px 72px; }
  .top { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,.12); padding-bottom: 18px; margin-bottom: 28px; }
  .brand { font-weight: 700; letter-spacing: -0.02em; font-size: 1rem; }
  .tag { font-family: monospace; font-size: .74rem; color: #a1a1aa; text-transform: uppercase; letter-spacing: .08em; }
  h1 { font-size: 1.85rem; line-height: 1.2; letter-spacing: -0.03em; margin: 0 0 14px; }
  h2 { font-size: 1rem; text-transform: uppercase; letter-spacing: .08em; font-family: monospace; color: #a1a1aa; margin: 30px 0 12px; }
  .lead { font-size: 1.02rem; color: #d4d4d8; margin: 0 0 24px; }
  .grid { display: grid; gap: 12px; }
  .box { background: #111115; border: 1px solid rgba(255,255,255,.1); border-radius: 8px; padding: 16px 18px; }
  .box-head { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
  .muted { color: #a1a1aa; font-size: .9rem; }
  .fix { margin-top: 8px; color: #34d399; font-size: .88rem; }
  ul { margin: 8px 0 0; padding-left: 18px; color: #d4d4d8; }
  li { margin-bottom: 5px; }
  .note { margin-top: 22px; padding: 14px 16px; border: 1px solid rgba(52,211,153,.35); background: rgba(52,211,153,.06); border-radius: 8px; color: #34d399; font-size: .9rem; }
  .actions { display: flex; gap: 12px; margin-top: 32px; flex-wrap: wrap; }
  .btn { display: inline-block; padding: 10px 18px; border-radius: 6px; font-weight: 600; font-size: .88rem; text-decoration: none; cursor: pointer; border: 1px solid rgba(255,255,255,.2); color: #f4f4f5; background: transparent; }
  .btn-primary { background: #f4f4f5; color: #09090b; border-color: #f4f4f5; }
  .foot { margin-top: 40px; padding-top: 18px; border-top: 1px solid rgba(255,255,255,.1); color: #71717a; font-size: .82rem; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
  @media print {
    body { background: #fff; color: #111; }
    .box { background: #fafafa; border-color: #ddd; color: #111; }
    .lead, ul, .muted { color: #333; }
    .fix, .note { color: #047857; border-color: #047857; background: #ecfdf5; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div>
        <div class="brand">Kiks Studios</div>
        <div class="tag">One studio for everything you put out · www.kiksstudios.com</div>
      </div>
      <div class="tag">${isProposal ? 'PROJECT PROPOSAL' : 'BRAND & SITE TEARDOWN'}</div>
    </div>
    <h1>${escapeHtml(pageTitle)}</h1>
    <div class="tag" style="margin-bottom:20px">Prepared for ${escapeHtml(lead.name)} (${escapeHtml(lead.domain)})</div>
    ${bodyHtml}
    <div class="actions no-print">
      <a class="btn btn-primary" href="${calUrl}" target="_blank" rel="noreferrer">Book a 15-Min Call</a>
      <button class="btn" onclick="window.print()">Download / Save as PDF</button>
    </div>
    <div class="foot">
      <span>Prepared by ${sender}, Kiks Studios</span>
      <span>www.kiksstudios.com · contact@kiksstudios.com</span>
    </div>
  </div>
</body>
</html>`;
}
