import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Inbox,
  Send,
  Settings as SettingsIcon,
  Sparkles,
  RefreshCw,
  ExternalLink,
  Trash2,
  Check,
  Mail,
  Plus,
} from 'lucide-react';

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function countWords(text) {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

export default function App() {
  const [tab, setTab] = useState('queue');
  const [leads, setLeads] = useState([]);
  const [stats, setStats] = useState({
    total: 0,
    drafted: 0,
    sent: 0,
    sentToday: 0,
    dailyLimit: 25,
    hasGeminiKey: false,
    hasSmtpPass: false,
  });
  const [logs, setLogs] = useState([]);
  const [settings, setSettings] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState('');

  // Discover form state
  const [query, setQuery] = useState('D2C clothing brands');
  const [city, setCity] = useState('Bengaluru');
  const [limit, setLimit] = useState(6);
  const [bulkUrls, setBulkUrls] = useState('https://www.uniq-you.com');

  // Inline editor state for selected lead
  const [editEmail, setEditEmail] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editFollowup, setEditFollowup] = useState('');
  const [showFollowup, setShowFollowup] = useState(false);

  const flash = useCallback((type, text) => {
    setBanner({ type, text });
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [leadRes, logRes, setRes] = await Promise.all([
        api('/api/leads'),
        api('/api/logs'),
        api('/api/settings'),
      ]);
      setLeads(leadRes.leads || []);
      setStats(leadRes.stats || {});
      setLogs(logRes.logs || []);
      setSettings(setRes);
      if (!selectedId && leadRes.leads?.length) {
        setSelectedId(leadRes.leads[0].id);
      }
    } catch (err) {
      flash('err', err.message);
    }
  }, [flash, selectedId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectedLead = leads.find((l) => l.id === selectedId) || null;

  useEffect(() => {
    if (!selectedLead) return;
    setEditEmail(selectedLead.primary_email || '');
    setEditSubject(selectedLead.subject || '');
    setEditBody(selectedLead.body || '');
    setEditFollowup(selectedLead.followup_body || '');
  }, [selectedLead?.id, selectedLead?.updated_at]);

  const handleDiscover = async (e) => {
    e.preventDefault();
    setBusy('discover');
    setBanner(null);
    try {
      const res = await api('/api/leads/discover', {
        method: 'POST',
        body: JSON.stringify({ query, city, limit: Number(limit) }),
      });
      await loadAll();
      if (res.leads?.length) {
        setSelectedId(res.leads[0].id);
        setTab('queue');
        flash('ok', `Found ${res.count} brand leads. Click "Analyze & Draft" to inspect their sites & generate pitches.`);
      } else {
        flash('err', 'No brand websites matched that search. Try a broader query or paste URLs directly.');
      }
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleImportUrls = async (e) => {
    e.preventDefault();
    setBusy('import');
    setBanner(null);
    try {
      const res = await api('/api/leads/import', {
        method: 'POST',
        body: JSON.stringify({ urls: bulkUrls, niche: query, city }),
      });
      await loadAll();
      if (res.leads?.length) {
        const first = res.leads[0];
        setSelectedId(first.id);
        setTab('queue');
        flash('ok', `Added ${res.count} lead(s). Analyzing ${first.domain} now...`);
        setBusy(`analyze-${first.id}`);
        const analyzed = await api(`/api/leads/${first.id}/analyze`, {
          method: 'POST',
          body: JSON.stringify({ tone: 'short' }),
        });
        await loadAll();
        flash(
          'ok',
          analyzed.usedAi
            ? `Analyzed ${first.domain} with Gemini AI and generated a custom pitch.`
            : `Scraped ${first.domain} & built draft (add your Gemini API key in Settings for full AI USP personalization).`
        );
      }
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleAnalyzeAll = async () => {
    setBusy('analyze-all');
    setBanner(null);
    try {
      const res = await api('/api/leads/analyze-all', { method: 'POST' });
      await loadAll();
      flash(
        'ok',
        `Analyzed ${res.analyzedCount}/${res.totalAttempted} leads — found emails for ${res.emailsFound} brands and generated custom pitches.`
      );
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleAnalyze = async (leadId, tone = 'short') => {
    setBusy(`analyze-${leadId}`);
    setBanner(null);
    try {
      const res = await api(`/api/leads/${leadId}/analyze`, {
        method: 'POST',
        body: JSON.stringify({ tone }),
      });
      await loadAll();
      flash(
        'ok',
        res.usedAi
          ? `Scraped ${res.lead.domain} & drafted personalized Gemini email.`
          : `Scraped ${res.lead.domain} (using fallback template — paste Gemini API key in Settings for AI mode).`
      );
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleRegenerate = async (tone) => {
    if (!selectedLead) return;
    setBusy(`regen-${tone}`);
    setBanner(null);
    try {
      const res = await api(`/api/leads/${selectedLead.id}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({ tone }),
      });
      await loadAll();
      flash('ok', `Regenerated pitch in "${tone}" style (${countWords(res.lead.body)} words).`);
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleSaveDraft = async () => {
    if (!selectedLead) return;
    setBusy('save');
    try {
      await api(`/api/leads/${selectedLead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          primary_email: editEmail,
          subject: editSubject,
          body: editBody,
          followup_body: editFollowup,
        }),
      });
      await loadAll();
      flash('ok', 'Draft saved.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleSend = async () => {
    if (!selectedLead) return;
    setBusy('send');
    setBanner(null);
    try {
      await api(`/api/leads/${selectedLead.id}/send`, {
        method: 'POST',
        body: JSON.stringify({
          to: editEmail,
          subject: editSubject,
          body: showFollowup ? editFollowup : editBody,
        }),
      });
      await loadAll();
      flash('ok', `Email sent directly to ${editEmail} via Gmail SMTP.`);
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleDelete = async (id) => {
    await api(`/api/leads/${id}`, { method: 'DELETE' });
    if (selectedId === id) setSelectedId(null);
    await loadAll();
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setBusy('settings');
    try {
      const updated = await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(updated);
      await loadAll();
      flash('ok', 'Settings saved to local SQLite.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleTestSmtp = async () => {
    setBusy('smtp-test');
    setBanner(null);
    try {
      const res = await api('/api/smtp/test', {
        method: 'POST',
        body: JSON.stringify(settings),
      });
      if (res.provider === 'resend') {
        const domainInfo = res.domains?.length
          ? ` Verified domains: ${res.domains.join(', ')}`
          : ' Tip: add & verify kiksstudios.com in resend.com/domains to send from bhumith@kiksstudios.com.';
        flash('ok', `Resend API key verified!${domainInfo}`);
      } else {
        flash('ok', `SMTP verified! Ready to send from ${res.user} (${res.host}).`);
      }
    } catch (err) {
      flash('err', `Connection test failed: ${err.message}`);
    } finally {
      setBusy('');
    }
  };

  const openInGmail = () => {
    const bodyText = showFollowup ? editFollowup : editBody;
    const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
      editEmail
    )}&su=${encodeURIComponent(editSubject)}&body=${encodeURIComponent(bodyText)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            <div className="brand-title">Kiks Outreach</div>
            <div className="brand-sub">KIKSSTUDIOS LLP · AI ENGINE</div>
          </div>

          <nav className="nav">
            <button
              type="button"
              className={`nav-btn ${tab === 'discover' ? 'active' : ''}`}
              onClick={() => setTab('discover')}
            >
              <span className="nav-left">
                <Search size={15} /> Discover Leads
              </span>
            </button>

            <button
              type="button"
              className={`nav-btn ${tab === 'queue' ? 'active' : ''}`}
              onClick={() => setTab('queue')}
            >
              <span className="nav-left">
                <Inbox size={15} /> Review Queue
              </span>
              <span className="badge">{stats.total || 0}</span>
            </button>

            <button
              type="button"
              className={`nav-btn ${tab === 'logs' ? 'active' : ''}`}
              onClick={() => setTab('logs')}
            >
              <span className="nav-left">
                <Send size={15} /> Sent Log
              </span>
              <span className="badge">{stats.sent || 0}</span>
            </button>

            <button
              type="button"
              className={`nav-btn ${tab === 'settings' ? 'active' : ''}`}
              onClick={() => setTab('settings')}
            >
              <span className="nav-left">
                <SettingsIcon size={15} /> Settings
              </span>
            </button>
          </nav>
        </div>

        <div className="sidebar-foot">
          <div className="status-row">
            <span>
              <span className={`dot ${stats.hasGeminiKey ? 'ok' : 'warn'}`} />
              Gemini AI
            </span>
            <span>{stats.hasGeminiKey ? 'Ready' : 'No key'}</span>
          </div>
          <div className="status-row">
            <span>
              <span className={`dot ${stats.mailerReady ? 'ok' : 'warn'}`} />
              {stats.emailProvider === 'resend' ? 'Resend API' : 'Gmail SMTP'}
            </span>
            <span>{stats.mailerReady ? 'Ready' : 'Setup'}</span>
          </div>
          <div className="status-row">
            <span>Sent today</span>
            <span>
              {stats.sentToday || 0} / {stats.dailyLimit || 25}
            </span>
          </div>
        </div>
      </aside>

      <main className="main">
        {banner && (
          <div className={`banner ${banner.type}`}>
            <span>{banner.text}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setBanner(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* ============================================================
            TAB 1: DISCOVER LEADS
           ============================================================ */}
        {tab === 'discover' && (
          <>
            <div className="page-head">
              <div>
                <h1 className="page-title">Discover Leads</h1>
                <p className="page-sub">
                  Search brand websites by niche &amp; city, or paste specific URLs to scrape and pitch.
                </p>
              </div>
            </div>

            <div className="grid-2">
              <form className="card" onSubmit={handleDiscover}>
                <h2 className="card-title">Auto-Find by Niche &amp; City</h2>
                <p className="card-desc">
                  Filters out marketplaces &amp; directories so you get real brand domains.
                </p>

                <div className="field">
                  <label>Niche / Target Audience</label>
                  <input
                    className="input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="e.g. D2C streetwear clothing brands"
                  />
                </div>

                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>City / Region</label>
                    <input
                      className="input"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Bengaluru"
                    />
                  </div>
                  <div className="field">
                    <label>Max Leads</label>
                    <input
                      className="input"
                      type="number"
                      min="1"
                      max="15"
                      value={limit}
                      onChange={(e) => setLimit(e.target.value)}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy === 'discover'}
                >
                  {busy === 'discover' ? (
                    <RefreshCw size={14} className="spin" />
                  ) : (
                    <Search size={14} />
                  )}
                  <span>{busy === 'discover' ? 'Searching...' : 'Find Leads'}</span>
                </button>
              </form>

              <form className="card" onSubmit={handleImportUrls}>
                <h2 className="card-title">Direct URL Import &amp; Instant Audit</h2>
                <p className="card-desc">
                  Paste one or more brand URLs (one per line). Automatically scrapes &amp; drafts the first lead.
                </p>

                <div className="field">
                  <label>Website URLs</label>
                  <textarea
                    className="textarea"
                    rows={5}
                    value={bulkUrls}
                    onChange={(e) => setBulkUrls(e.target.value)}
                    placeholder={'https://www.uniq-you.com\nhttps://examplebrand.in'}
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy.startsWith('import') || busy.startsWith('analyze')}
                >
                  <Plus size={14} />
                  <span>Import &amp; Analyze</span>
                </button>
              </form>
            </div>
          </>
        )}

        {/* ============================================================
            TAB 2: REVIEW QUEUE & 1-CLICK SEND
           ============================================================ */}
        {tab === 'queue' && (
          <>
            <div className="page-head">
              <div>
                <h1 className="page-title">Review Queue</h1>
                <p className="page-sub">
                  Inspect each brand’s USP &amp; site audit findings, polish the draft, and send via Gmail SMTP.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={handleAnalyzeAll}
                  disabled={busy === 'analyze-all'}
                >
                  {busy === 'analyze-all' ? (
                    <RefreshCw size={14} className="spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  <span>
                    {busy === 'analyze-all' ? 'Finding Emails & Drafting...' : 'Analyze All New'}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setTab('discover')}
                >
                  <Plus size={14} /> Add Leads
                </button>
              </div>
            </div>

            {leads.length === 0 ? (
              <div className="card" style={{ textAlign: 'center', padding: 48 }}>
                <p style={{ margin: '0 0 14px', color: 'var(--muted)' }}>
                  No leads yet. Discover brands by niche or import a URL like <strong>uniq-you.com</strong> to test the full pipeline.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setTab('discover')}
                >
                  <Search size={14} /> Go to Discover Leads
                </button>
              </div>
            ) : (
              <div className="queue-layout">
                <div className="lead-list">
                  {leads.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      className={`lead-item ${selectedId === l.id ? 'active' : ''}`}
                      onClick={() => setSelectedId(l.id)}
                    >
                      <div className="lead-item-top">
                        <span className="lead-name">{l.name}</span>
                        <span className={`pill ${l.status}`}>{l.status}</span>
                      </div>
                      <div className="lead-meta">{l.domain}</div>
                      <div className="lead-meta">
                        {l.primary_email || 'No email found yet'}
                      </div>
                    </button>
                  ))}
                </div>

                {selectedLead && (
                  <div style={{ display: 'grid', gap: 16 }}>
                    {/* Lead Intel & Audit Card */}
                    <div className="card">
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 12,
                          marginBottom: 14,
                        }}
                      >
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
                              {selectedLead.name}
                            </h2>
                            {selectedLead.stage && (
                              <span className="pill">{selectedLead.stage}</span>
                            )}
                          </div>
                          <a
                            href={selectedLead.website}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              fontFamily: 'var(--mono)',
                              fontSize: '0.76rem',
                              color: 'var(--muted)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              marginTop: 4,
                            }}
                          >
                            {selectedLead.website} <ExternalLink size={12} />
                          </a>
                        </div>

                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={busy === `analyze-${selectedLead.id}`}
                            onClick={() => handleAnalyze(selectedLead.id, selectedLead.tone || 'short')}
                          >
                            {busy === `analyze-${selectedLead.id}` ? (
                              <RefreshCw size={13} className="spin" />
                            ) : (
                              <Sparkles size={13} />
                            )}
                            <span>
                              {busy === `analyze-${selectedLead.id}`
                                ? 'Analyzing...'
                                : 'Scrape & Draft'}
                            </span>
                          </button>

                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => handleDelete(selectedLead.id)}
                            title="Remove lead"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      {selectedLead.usp_summary && (
                        <div style={{ marginBottom: 12, fontSize: '0.86rem', lineHeight: 1.55 }}>
                          <strong style={{ color: 'var(--ink)' }}>USP: </strong>
                          <span style={{ color: 'var(--muted)' }}>
                            {selectedLead.usp_summary}
                          </span>
                        </div>
                      )}

                      {selectedLead.pitch_angle && (
                        <div style={{ marginBottom: 12, fontSize: '0.86rem', lineHeight: 1.55 }}>
                          <strong style={{ color: 'var(--ink)' }}>KiksStudios Angle: </strong>
                          <span style={{ color: 'var(--muted)' }}>
                            {selectedLead.pitch_angle}
                          </span>
                        </div>
                      )}

                      {selectedLead.audit_signals?.length > 0 && (
                        <div style={{ marginTop: 10 }}>
                          <div
                            style={{
                              fontFamily: 'var(--mono)',
                              fontSize: '0.68rem',
                              textTransform: 'uppercase',
                              letterSpacing: '0.08em',
                              color: 'var(--dim)',
                            }}
                          >
                            Live Site Audit Findings
                          </div>
                          <ul className="audit-list">
                            {selectedLead.audit_signals.map((sig, i) => (
                              <li key={i}>{sig}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {selectedLead.emails?.length > 1 && (
                        <div style={{ marginTop: 12 }}>
                          <div
                            style={{
                              fontFamily: 'var(--mono)',
                              fontSize: '0.68rem',
                              color: 'var(--dim)',
                              marginBottom: 6,
                            }}
                          >
                            FOUND EMAILS (CLICK TO SELECT)
                          </div>
                          <div className="chip-row">
                            {selectedLead.emails.map((em) => (
                              <button
                                key={em}
                                type="button"
                                className={`chip ${editEmail === em ? 'active' : ''}`}
                                onClick={() => setEditEmail(em)}
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Email Composer & Send Card */}
                    <div className="card">
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          marginBottom: 16,
                        }}
                      >
                        <div className="chip-row">
                          {[
                            { id: 'short', label: 'Magnetic Pitch' },
                            { id: 'visual', label: 'Visual / Shoot' },
                            { id: 'tech', label: 'Site Audit + AI' },
                          ].map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              className={`chip ${selectedLead.tone === t.id ? 'active' : ''}`}
                              disabled={Boolean(busy)}
                              onClick={() => handleRegenerate(t.id)}
                            >
                              {busy === `regen-${t.id}` ? 'Writing...' : t.label}
                            </button>
                          ))}
                        </div>

                        <div className="chip-row">
                          <button
                            type="button"
                            className={`chip ${!showFollowup ? 'active' : ''}`}
                            onClick={() => setShowFollowup(false)}
                          >
                            Initial ({countWords(editBody)}w)
                          </button>
                          <button
                            type="button"
                            className={`chip ${showFollowup ? 'active' : ''}`}
                            onClick={() => setShowFollowup(true)}
                          >
                            3-Day Follow-up ({countWords(editFollowup)}w)
                          </button>
                        </div>
                      </div>

                      <div className="field">
                        <label>To (Recipient Email)</label>
                        <input
                          className="input"
                          value={editEmail}
                          onChange={(e) => setEditEmail(e.target.value)}
                          placeholder="founder@brand.com"
                        />
                      </div>

                      <div className="field">
                        <label>Subject</label>
                        <input
                          className="input"
                          value={editSubject}
                          onChange={(e) => setEditSubject(e.target.value)}
                          placeholder="quick note on..."
                        />
                      </div>

                      <div className="field">
                        <label>{showFollowup ? '3-Day Follow-Up Body' : 'Email Body'}</label>
                        <textarea
                          className="textarea"
                          rows={10}
                          value={showFollowup ? editFollowup : editBody}
                          onChange={(e) =>
                            showFollowup
                              ? setEditFollowup(e.target.value)
                              : setEditBody(e.target.value)
                          }
                        />
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="btn"
                            onClick={handleSaveDraft}
                            disabled={busy === 'save'}
                          >
                            <Check size={14} /> Save Draft
                          </button>
                          <button type="button" className="btn" onClick={openInGmail}>
                            <Mail size={14} /> Open in Gmail
                          </button>
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={handleSend}
                          disabled={busy === 'send' || !editEmail}
                        >
                          {busy === 'send' ? (
                            <RefreshCw size={14} className="spin" />
                          ) : (
                            <Send size={14} />
                          )}
                          <span>
                            {busy === 'send'
                              ? 'Sending...'
                              : stats.emailProvider === 'resend'
                                ? 'Approve & Send via Resend'
                                : 'Approve & Send via SMTP'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* ============================================================
            TAB 3: SENT LOG
           ============================================================ */}
        {tab === 'logs' && (
          <>
            <div className="page-head">
              <div>
                <h1 className="page-title">Sent Log</h1>
                <p className="page-sub">
                  Audit trail of all outgoing emails (enforces daily rate caps and duplicate protection).
                </p>
              </div>
            </div>

            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Time (UTC)</th>
                    <th>Recipient</th>
                    <th>Subject</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ color: 'var(--muted)', padding: 28 }}>
                        No emails sent yet.
                      </td>
                    </tr>
                  ) : (
                    logs.map((row) => (
                      <tr key={row.id}>
                        <td style={{ fontFamily: 'var(--mono)', fontSize: '0.74rem', color: 'var(--dim)' }}>
                          {row.sent_at}
                        </td>
                        <td style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem' }}>
                          {row.to_email}
                        </td>
                        <td>{row.subject}</td>
                        <td>
                          <span className={`pill ${row.status}`}>{row.status}</span>
                          {row.error && (
                            <div style={{ fontSize: '0.74rem', color: 'var(--err)', marginTop: 4 }}>
                              {row.error}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* ============================================================
            TAB 4: SETTINGS & STUDIO PROFILE
           ============================================================ */}
        {tab === 'settings' && settings && (
          <>
            <div className="page-head">
              <div>
                <h1 className="page-title">Settings &amp; Studio Profile</h1>
                <p className="page-sub">
                  Configure Gemini API, Gmail/Google Workspace SMTP App Password, and KiksStudios LLP context.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveSettings} style={{ display: 'grid', gap: 20 }}>
              <div className="grid-2">
                <div className="card">
                  <h2 className="card-title">AI &amp; Search Keys</h2>
                  <p className="card-desc">
                    Stored locally in SQLite (never committed to Git).
                  </p>

                  <div className="field">
                    <label>Gemini API Key (aistudio.google.com/apikey)</label>
                    <input
                      className="input"
                      type="password"
                      value={settings.gemini_api_key}
                      onChange={(e) =>
                        setSettings({ ...settings, gemini_api_key: e.target.value })
                      }
                      placeholder="AIza..."
                    />
                  </div>

                  <div className="field">
                    <label>Gemini Model</label>
                    <select
                      className="select"
                      value={settings.gemini_model}
                      onChange={(e) =>
                        setSettings({ ...settings, gemini_model: e.target.value })
                      }
                    >
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recommended)</option>
                      <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                      <option value="gemini-3.5-pro">gemini-3.5-pro</option>
                    </select>
                  </div>

                  <div className="field">
                    <label>Serper.dev API Key (Optional — DuckDuckGo used if blank)</label>
                    <input
                      className="input"
                      type="password"
                      value={settings.serper_api_key}
                      onChange={(e) =>
                        setSettings({ ...settings, serper_api_key: e.target.value })
                      }
                      placeholder="Optional Google search API key"
                    />
                  </div>
                </div>

                <div className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div>
                      <h2 className="card-title">Email Sending</h2>
                      <p className="card-desc" style={{ marginBottom: 0 }}>
                        Use Resend API (no Google SMTP blocks) or Gmail/Workspace SMTP.
                      </p>
                    </div>
                  </div>

                  <div className="chip-row" style={{ marginBottom: 16 }}>
                    <button
                      type="button"
                      className={`chip ${(settings.email_provider || 'resend') === 'resend' ? 'active' : ''}`}
                      onClick={() => setSettings({ ...settings, email_provider: 'resend' })}
                    >
                      Resend API (Recommended)
                    </button>
                    <button
                      type="button"
                      className={`chip ${settings.email_provider === 'smtp' ? 'active' : ''}`}
                      onClick={() => setSettings({ ...settings, email_provider: 'smtp' })}
                    >
                      Gmail / Workspace SMTP
                    </button>
                  </div>

                  <div className="grid-2" style={{ gap: 12 }}>
                    <div className="field">
                      <label>Sender Name</label>
                      <input
                        className="input"
                        value={settings.sender_name}
                        onChange={(e) =>
                          setSettings({ ...settings, sender_name: e.target.value })
                        }
                      />
                    </div>
                    <div className="field">
                      <label>Daily Send Cap</label>
                      <input
                        className="input"
                        type="number"
                        value={settings.daily_send_limit}
                        onChange={(e) =>
                          setSettings({ ...settings, daily_send_limit: e.target.value })
                        }
                      />
                    </div>
                  </div>

                  {(settings.email_provider || 'resend') === 'resend' ? (
                    <>
                      <div className="field">
                        <label>Resend API Key (resend.com/api-keys)</label>
                        <input
                          className="input"
                          type="password"
                          value={settings.resend_api_key || ''}
                          onChange={(e) =>
                            setSettings({ ...settings, resend_api_key: e.target.value })
                          }
                          placeholder="re_..."
                        />
                      </div>

                      <div className="field">
                        <label>From Email (Verify kiksstudios.com in Resend Domains)</label>
                        <input
                          className="input"
                          value={settings.from_email || 'bhumith@kiksstudios.com'}
                          onChange={(e) =>
                            setSettings({ ...settings, from_email: e.target.value })
                          }
                          placeholder="bhumith@kiksstudios.com"
                        />
                      </div>

                      <div className="field">
                        <label>Reply-To Email</label>
                        <input
                          className="input"
                          value={settings.reply_to_email || ''}
                          onChange={(e) =>
                            setSettings({ ...settings, reply_to_email: e.target.value })
                          }
                          placeholder="bhumith@kiksstudios.com"
                        />
                      </div>

                      <button
                        type="button"
                        className="btn"
                        onClick={handleTestSmtp}
                        disabled={busy === 'smtp-test'}
                      >
                        {busy === 'smtp-test' ? 'Testing...' : 'Test Resend Connection'}
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="field">
                        <label>SMTP Login Email (Exact Google Account of App Password)</label>
                        <input
                          className="input"
                          value={settings.smtp_user}
                          onChange={(e) =>
                            setSettings({ ...settings, smtp_user: e.target.value })
                          }
                          placeholder="bhumith@kiksstudios.com"
                        />
                      </div>

                      <div className="field">
                        <label>Reply-To Email (Where Replies Go)</label>
                        <input
                          className="input"
                          value={settings.reply_to_email || ''}
                          onChange={(e) =>
                            setSettings({ ...settings, reply_to_email: e.target.value })
                          }
                          placeholder="bhumith@kiksstudios.com"
                        />
                      </div>

                      <div className="field">
                        <label>
                          Google App Password ({(settings.smtp_pass || '').replace(/\s+/g, '').length}/16 chars)
                        </label>
                        <input
                          className="input"
                          type="password"
                          value={settings.smtp_pass}
                          onChange={(e) =>
                            setSettings({ ...settings, smtp_pass: e.target.value })
                          }
                          placeholder="16-letter password shown by Google"
                        />
                      </div>

                      <button
                        type="button"
                        className="btn"
                        onClick={handleTestSmtp}
                        disabled={busy === 'smtp-test'}
                      >
                        {busy === 'smtp-test' ? 'Testing...' : 'Test SMTP Connection'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="card">
                <h2 className="card-title">KiksStudios LLP Pitch Profile</h2>
                <p className="card-desc">
                  Gemini reads this profile on every lead so every pitch matches your real services &amp; tone.
                </p>
                <div className="field">
                  <textarea
                    className="textarea"
                    rows={7}
                    value={settings.studio_profile}
                    onChange={(e) =>
                      setSettings({ ...settings, studio_profile: e.target.value })
                    }
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy === 'settings'}
                >
                  <Check size={14} /> Save All Settings
                </button>
              </div>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
