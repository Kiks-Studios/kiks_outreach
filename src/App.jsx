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
  MessageCircle,
  Copy,
  Zap,
  Square,
  QrCode,
  Unlink,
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
  const [tab, setTab] = useState('autopilot');
  const [leads, setLeads] = useState([]);
  const [stats, setStats] = useState({
    total: 0,
    drafted: 0,
    sent: 0,
    sentToday: 0,
    dailyLimit: 25,
    waSentToday: 0,
    dailyWaLimit: 15,
    hasGeminiKey: false,
    mailerReady: false,
    waConnected: false,
    hasWaCloud: false,
  });
  const [logs, setLogs] = useState([]);
  const [settings, setSettings] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState('');

  // Autopilot + WhatsApp live status
  const [autopilot, setAutopilot] = useState({
    running: false,
    phase: 'idle',
    stats: { discovered: 0, analyzed: 0, emailsSent: 0, waSent: 0, skipped: 0, errors: 0 },
    logs: [],
    nextRunAt: '',
    whatsapp: { status: 'disconnected', qrDataUrl: '', mePhone: '', lastError: '' },
  });
  const [autoForm, setAutoForm] = useState({
    niche: 'new clothing brand',
    city: 'Bengaluru',
    limit: 8,
    tone: 'short',
    minFitScore: 60,
    sendEmail: true,
    sendWhatsApp: true,
    includeExisting: true,
    continuous: true,
    delaySeconds: 30,
  });

  // Track active 100-WA rotation index so Discover Leads & Autopilot auto-update when lead type rotates
  const [lastSyncedRotIdx, setLastSyncedRotIdx] = useState(-1);

  useEffect(() => {
    const rot = autopilot.rotation;
    if (!rot?.current) return;
    if (rot.currentIndex !== lastSyncedRotIdx) {
      setLastSyncedRotIdx(rot.currentIndex);
      setQuery(rot.current.niche);
      setCity(rot.current.city);
      setAutoForm((prev) => ({
        ...prev,
        niche: rot.current.niche,
        city: rot.current.city,
      }));
    }
  }, [autopilot.rotation, lastSyncedRotIdx]);

  const handleNextLeadType = async () => {
    setBusy('rotate');
    try {
      const st = await api('/api/autopilot/rotation/next', { method: 'POST' });
      setAutopilot(st);
      if (st.rotation?.current) {
        setLastSyncedRotIdx(st.rotation.currentIndex);
        setQuery(st.rotation.current.niche);
        setCity(st.rotation.current.city);
        setAutoForm((prev) => ({
          ...prev,
          niche: st.rotation.current.niche,
          city: st.rotation.current.city,
        }));
        flash(
          'ok',
          `Switched lead type to "${st.rotation.current.niche}" (${st.rotation.current.city}).`
        );
      }
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  // Discover form state
  const [query, setQuery] = useState('D2C clothing brands');
  const [city, setCity] = useState('Bengaluru');
  const [limit, setLimit] = useState(6);
  const [bulkUrls, setBulkUrls] = useState('https://www.uniq-you.com');

  // Inline editor state for selected lead
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editFollowup, setEditFollowup] = useState('');
  const [editWa, setEditWa] = useState('');
  const [editWaFollowup, setEditWaFollowup] = useState('');
  const [composerView, setComposerView] = useState('email'); // 'email' | 'followup' | 'whatsapp'

  const flash = useCallback((type, text) => {
    setBanner({ type, text });
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [leadRes, logRes, setRes, autoRes] = await Promise.all([
        api('/api/leads'),
        api('/api/logs'),
        api('/api/settings'),
        api('/api/autopilot/status'),
      ]);
      setLeads(leadRes.leads || []);
      setStats(leadRes.stats || {});
      setLogs(logRes.logs || []);
      setSettings(setRes);
      setAutopilot(autoRes);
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

  // Live polling while Autopilot is running or WhatsApp QR is connecting/displayed
  useEffect(() => {
    const waStat = autopilot.whatsapp?.status;
    const shouldPoll =
      autopilot.running || waStat === 'connecting' || waStat === 'qr' || tab === 'autopilot';
    if (!shouldPoll) return;
    const timer = setInterval(async () => {
      try {
        const autoRes = await api('/api/autopilot/status');
        setAutopilot(autoRes);
        if (autoRes.running || autopilot.running) {
          const [leadRes, logRes] = await Promise.all([api('/api/leads'), api('/api/logs')]);
          setLeads(leadRes.leads || []);
          setStats(leadRes.stats || {});
          setLogs(logRes.logs || []);
        }
      } catch {
        // ignore transient poll error
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [autopilot.running, autopilot.whatsapp?.status, tab]);

  const selectedLead = leads.find((l) => l.id === selectedId) || null;

  useEffect(() => {
    if (!selectedLead) return;
    setEditEmail(selectedLead.primary_email || '');
    setEditPhone(selectedLead.primary_phone || '');
    setEditSubject(selectedLead.subject || '');
    setEditBody(selectedLead.body || '');
    setEditFollowup(selectedLead.followup_body || '');
    setEditWa(selectedLead.whatsapp_message || '');
    setEditWaFollowup(selectedLead.whatsapp_followup || '');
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
          primary_phone: editPhone,
          subject: editSubject,
          body: editBody,
          followup_body: editFollowup,
          whatsapp_message: editWa,
          whatsapp_followup: editWaFollowup,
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
          body: composerView === 'followup' ? editFollowup : editBody,
        }),
      });
      await loadAll();
      flash('ok', `Email sent directly to ${editEmail}.`);
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleWhatsApp = async (mode = 'direct') => {
    if (!selectedLead) return;
    setBusy(`wa-${mode}`);
    setBanner(null);
    try {
      const res = await api(`/api/leads/${selectedLead.id}/whatsapp`, {
        method: 'POST',
        body: JSON.stringify({
          phone: editPhone,
          message: editWa,
          mode,
        }),
      });
      await loadAll();
      if (mode === 'web' && res.waUrl) {
        window.open(res.waUrl, '_blank', 'noopener,noreferrer');
      } else {
        flash('ok', `WhatsApp sent directly to +${res.lead.primary_phone}!`);
      }
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleLinkWhatsApp = async () => {
    setBusy('wa-link');
    setBanner(null);
    try {
      const st = await api('/api/whatsapp/connect', { method: 'POST' });
      setAutopilot((prev) => ({ ...prev, whatsapp: st }));
      flash('ok', 'Generating WhatsApp QR code — scan it with WhatsApp → Linked Devices on your phone.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleDisconnectWhatsApp = async () => {
    setBusy('wa-unlink');
    try {
      const st = await api('/api/whatsapp/disconnect', { method: 'POST' });
      setAutopilot((prev) => ({ ...prev, whatsapp: st }));
      await loadAll();
      flash('ok', 'WhatsApp unlinked.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleStartAutopilot = async (e) => {
    e.preventDefault();
    setBanner(null);
    try {
      const st = await api('/api/autopilot/start', {
        method: 'POST',
        body: JSON.stringify({
          ...autoForm,
          limit: Number(autoForm.limit),
          minFitScore: Number(autoForm.minFitScore),
          delaySeconds: Number(autoForm.delaySeconds),
        }),
      });
      setAutopilot(st);
      flash('ok', 'Autopilot launched — discovering, scraping, drafting, and sending directly.');
    } catch (err) {
      flash('err', err.message);
    }
  };

  const handleStopAutopilot = async () => {
    const st = await api('/api/autopilot/stop', { method: 'POST' });
    setAutopilot(st);
  };

  const handleToggleEmailAutopilot = async (enabled) => {
    setBusy('email-auto');
    try {
      const st = await api('/api/autopilot/email/toggle', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      setAutopilot(st);
      setAutoForm((prev) => ({ ...prev, sendEmail: enabled }));
      flash('ok', enabled ? 'Email Autopilot enabled (25/day cap).' : 'Email Autopilot paused.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleRunEmailAutopilot = async () => {
    setBusy('email-run');
    setBanner(null);
    try {
      const st = await api('/api/autopilot/email/run', { method: 'POST' });
      setAutopilot(st);
      setAutoForm((prev) => ({ ...prev, sendEmail: true }));
      flash('ok', 'Email Autopilot batch started — sending queued qualified emails (max 25/day).');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleRunFollowUps = async () => {
    setBusy('followups');
    setBanner(null);
    try {
      const res = await api('/api/followups/run', { method: 'POST' });
      await loadAll();
      flash(
        'ok',
        `Follow-up check done — Sent ${res.emailsSent || 0} email(s) and ${res.waSent || 0} WhatsApp follow-up(s).`
      );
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
    const bodyText = composerView === 'followup' ? editFollowup : editBody;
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
              className={`nav-btn ${tab === 'autopilot' ? 'active' : ''}`}
              onClick={() => setTab('autopilot')}
            >
              <span className="nav-left">
                <Zap size={15} /> Autopilot
              </span>
              {autopilot.running && <span className="pill drafted">LIVE</span>}
            </button>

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
            <span>
              <span
                className={`dot ${
                  autopilot.whatsapp?.status === 'connected' || stats.hasWaCloud ? 'ok' : 'warn'
                }`}
              />
              WhatsApp
            </span>
            <span>
              {autopilot.whatsapp?.status === 'connected'
                ? 'Linked'
                : stats.hasWaCloud
                  ? 'Cloud'
                  : 'Scan QR'}
            </span>
          </div>
          <div className="status-row">
            <span>Email today</span>
            <span>
              {stats.sentToday || 0} / {stats.dailyLimit || 25}
            </span>
          </div>
          <div className="status-row">
            <span>WA today</span>
            <span>
              {stats.waSentToday || 0} / {Number(stats.dailyWaLimit) > 0 ? stats.dailyWaLimit : '∞'}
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
            TAB 0: FULL AUTOPILOT CONTROL ROOM
           ============================================================ */}
        {tab === 'autopilot' && (
          <>
            <div className="page-head">
              <div>
                <h1 className="page-title">Full Autopilot</h1>
                <p className="page-sub">
                  Zero-click outbound: auto-discover leads, scrape USP/emails/phones, draft with Gemini, and send Email + WhatsApp directly.
                </p>
              </div>
              {autopilot.running && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={handleStopAutopilot}
                >
                  <Square size={13} /> Stop Autopilot
                </button>
              )}
            </div>

            <div className="grid-2" style={{ marginBottom: 20 }}>
              {/* Autonomous Campaign Launcher */}
              <form className="card" onSubmit={handleStartAutopilot}>
                <h2 className="card-title">Autonomous Early-Stage Lead Hunter</h2>
                <p className="card-desc">
                  Hunts emerging brands needing websites, reels/media, or AI automation. Skips blogs &amp; agencies automatically. Email capped at 25/day; WhatsApp runs uncapped.
                </p>

                <div className="field">
                  <label>Active Lead Type (auto-switches every 100 WhatsApp messages)</label>
                  <input
                    className="input"
                    value={autoForm.niche}
                    onChange={(e) => setAutoForm({ ...autoForm, niche: e.target.value })}
                    placeholder="D2C clothing brands"
                  />
                </div>
                {autopilot.rotation && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--line)',
                      background: 'var(--bg)',
                      marginBottom: 14,
                      fontSize: '0.76rem',
                      color: 'var(--muted)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span>
                      <strong style={{ color: 'var(--ink)' }}>
                        {autopilot.rotation.progressInCurrent} / {autopilot.rotation.everyWaMessages} WA
                      </strong>{' '}
                      sent in this niche · Next:{' '}
                      <span style={{ color: 'var(--ink)' }}>
                        {autopilot.rotation.next?.niche} ({autopilot.rotation.next?.city})
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handleNextLeadType}
                      disabled={busy === 'rotate'}
                    >
                      <RefreshCw size={12} className={busy === 'rotate' ? 'spin' : ''} />
                      <span>Next Lead Type</span>
                    </button>
                  </div>
                )}

                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>City / Region</label>
                    <input
                      className="input"
                      value={autoForm.city}
                      onChange={(e) => setAutoForm({ ...autoForm, city: e.target.value })}
                      placeholder="Bengaluru"
                    />
                  </div>
                  <div className="field">
                    <label>Min ICP Fit Score (0–95)</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      max="95"
                      value={autoForm.minFitScore}
                      onChange={(e) =>
                        setAutoForm({ ...autoForm, minFitScore: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>Pitch Style</label>
                    <select
                      className="select"
                      value={autoForm.tone}
                      onChange={(e) => setAutoForm({ ...autoForm, tone: e.target.value })}
                    >
                      <option value="short">Magnetic Pitch</option>
                      <option value="visual">Visual / Shoot</option>
                      <option value="tech">Site Audit + AI</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Pacing Delay (sec)</label>
                    <input
                      className="input"
                      type="number"
                      min="5"
                      max="180"
                      value={autoForm.delaySeconds}
                      onChange={(e) =>
                        setAutoForm({ ...autoForm, delaySeconds: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 8, marginBottom: 16, fontSize: '0.84rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={autoForm.continuous}
                      onChange={(e) =>
                        setAutoForm({ ...autoForm, continuous: e.target.checked })
                      }
                    />
                    <span>
                      <strong>Continuous Hunter Mode</strong> — keep discovering &amp; messaging fresh clients until stopped
                    </span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={autoForm.sendEmail}
                      onChange={(e) => setAutoForm({ ...autoForm, sendEmail: e.target.checked })}
                    />
                    <span>Auto-send Email directly (strict 25/day spam cap)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={autoForm.sendWhatsApp}
                      onChange={(e) =>
                        setAutoForm({ ...autoForm, sendWhatsApp: e.target.checked })
                      }
                    />
                    <span>Auto-send WhatsApp DM directly (no daily cap)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={autoForm.includeExisting}
                      onChange={(e) =>
                        setAutoForm({ ...autoForm, includeExisting: e.target.checked })
                      }
                    />
                    <span>Also qualify &amp; send unsent leads already in queue</span>
                  </label>
                </div>

                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={autopilot.running}
                  >
                    {autopilot.running ? (
                      <RefreshCw size={14} className="spin" />
                    ) : (
                      <Zap size={14} />
                    )}
                    <span>
                      {autopilot.running ? `Running: ${autopilot.phase}` : 'Launch Autopilot'}
                    </span>
                  </button>
                </div>
              </form>

              {/* Right Column: Direct WhatsApp Automation + Direct Email Automation stacked */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                {/* Direct WhatsApp Session Linker (Scan QR Once) */}
                <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <h2 className="card-title">Direct WhatsApp Automation</h2>
                      <span
                        className={`pill ${
                          autopilot.whatsapp?.status === 'connected'
                            ? 'sent'
                            : autopilot.whatsapp?.status === 'qr'
                              ? 'drafted'
                              : ''
                        }`}
                      >
                        {autopilot.whatsapp?.status || 'disconnected'}
                      </span>
                    </div>
                    <p className="card-desc">
                      Scan once with WhatsApp on your phone (Linked Devices → Link a Device). Your session stays saved locally so Autopilot sends WhatsApp DMs directly with no daily cap.
                    </p>

                    {autopilot.whatsapp?.status === 'connected' ? (
                      <div
                        style={{
                          padding: 16,
                          borderRadius: 6,
                          border: '1px solid rgba(52, 211, 153, 0.35)',
                          background: 'rgba(52, 211, 153, 0.06)',
                          marginBottom: 16,
                        }}
                      >
                        <div style={{ fontWeight: 600, color: 'var(--ok)', marginBottom: 4 }}>
                          WhatsApp Connected &amp; Ready
                        </div>
                        <div style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem', color: 'var(--muted)' }}>
                          Account: +{autopilot.whatsapp.mePhone}
                          {autopilot.whatsapp.meName ? ` (${autopilot.whatsapp.meName})` : ''}
                        </div>
                      </div>
                    ) : autopilot.whatsapp?.qrDataUrl ? (
                      <div style={{ textAlign: 'center', padding: '8px 0 16px' }}>
                        <img
                          src={autopilot.whatsapp.qrDataUrl}
                          alt="Scan with WhatsApp Linked Devices"
                          style={{
                            width: 220,
                            height: 220,
                            borderRadius: 8,
                            background: '#fff',
                            padding: 6,
                          }}
                        />
                        <div style={{ fontFamily: 'var(--mono)', fontSize: '0.72rem', color: 'var(--muted)', marginTop: 8 }}>
                          Open WhatsApp on phone → Settings → Linked Devices → Link a Device
                        </div>
                      </div>
                    ) : (
                      <div
                        style={{
                          padding: 20,
                          borderRadius: 6,
                          border: '1px dashed var(--line-strong)',
                          color: 'var(--muted)',
                          fontSize: '0.83rem',
                          marginBottom: 16,
                        }}
                      >
                        {autopilot.whatsapp?.status === 'connecting'
                          ? 'Connecting to WhatsApp servers and generating QR code...'
                          : 'Not linked yet. Click "Link WhatsApp (QR)" below to pair your number in 10 seconds.'}
                        {autopilot.whatsapp?.lastError && (
                          <div style={{ color: 'var(--err)', marginTop: 8, fontSize: '0.78rem' }}>
                            {autopilot.whatsapp.lastError}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 10 }}>
                    {autopilot.whatsapp?.status === 'connected' ? (
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={handleDisconnectWhatsApp}
                        disabled={busy === 'wa-unlink'}
                      >
                        <Unlink size={14} /> Unlink WhatsApp
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={handleLinkWhatsApp}
                        disabled={busy === 'wa-link'}
                      >
                        <QrCode size={14} />
                        <span>
                          {autopilot.whatsapp?.status === 'qr'
                            ? 'Waiting for QR Scan...'
                            : 'Link WhatsApp (Show QR)'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Direct Email Automation Card (25/day spam-safe cap) */}
                <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <h2 className="card-title">Direct Email Automation</h2>
                      <span
                        className={`pill ${
                          autopilot.email?.status === 'active' || autopilot.email?.status === 'ready'
                            ? 'sent'
                            : autopilot.email?.status === 'cap_reached' || autopilot.email?.status === 'dns_pending'
                              ? 'drafted'
                              : ''
                        }`}
                      >
                        {autopilot.email?.status === 'active'
                          ? 'active'
                          : autopilot.email?.status === 'ready'
                            ? 'ready'
                            : autopilot.email?.status === 'cap_reached'
                              ? '25/25 cap reached'
                              : autopilot.email?.status === 'dns_pending'
                                ? 'verifying dns'
                                : autopilot.email?.status === 'paused'
                                  ? 'paused'
                                  : 'setup needed'}
                      </span>
                    </div>
                    <p className="card-desc">
                      Automatically emails qualified leads and 3-day follow-ups directly from your studio domain — strictly capped at {autopilot.email?.dailyCap || 25}/day to keep out of spam.
                    </p>

                    {autopilot.email?.configured ? (
                      <div
                        style={{
                          padding: 16,
                          borderRadius: 6,
                          border:
                            autopilot.email.status === 'dns_pending' || autopilot.email.status === 'paused'
                              ? '1px solid rgba(251, 191, 36, 0.35)'
                              : '1px solid rgba(52, 211, 153, 0.35)',
                          background:
                            autopilot.email.status === 'dns_pending' || autopilot.email.status === 'paused'
                              ? 'rgba(251, 191, 36, 0.06)'
                              : 'rgba(52, 211, 153, 0.06)',
                          marginBottom: 16,
                        }}
                      >
                        <div
                          style={{
                            fontWeight: 600,
                            color:
                              autopilot.email.status === 'dns_pending' || autopilot.email.status === 'paused'
                                ? 'var(--warn)'
                                : 'var(--ok)',
                            marginBottom: 4,
                          }}
                        >
                          {autopilot.email.status === 'paused'
                            ? 'Email Autopilot Paused'
                            : autopilot.email.status === 'dns_pending'
                              ? 'Waiting for Domain DNS Verification (auto-retries every 10 min)'
                              : autopilot.email.status === 'cap_reached'
                                ? 'Daily 25-Email Cap Reached (resumes tomorrow)'
                                : 'Email Autopilot Ready & Active'}
                        </div>
                        <div style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem', color: 'var(--muted)' }}>
                          From: {autopilot.email.fromEmail || settings.from_email} ({autopilot.email.provider === 'resend' ? 'Resend API' : 'SMTP'})
                        </div>
                        <div style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem', color: 'var(--muted)', marginTop: 4 }}>
                          Sent today: {autopilot.email.sentToday || 0} / {autopilot.email.dailyCap || 25} · Queued qualified leads: {autopilot.email.queued || 0}
                        </div>
                        {autopilot.email.lastError && (
                          <div style={{ color: 'var(--err)', marginTop: 8, fontSize: '0.76rem' }}>
                            Last note: {autopilot.email.lastError}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        style={{
                          padding: 18,
                          borderRadius: 6,
                          border: '1px dashed var(--line-strong)',
                          color: 'var(--muted)',
                          fontSize: '0.83rem',
                          marginBottom: 16,
                        }}
                      >
                        No email provider configured yet. Add your Resend API key or SMTP credentials in Settings to activate Email Autopilot.
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    {autopilot.email?.configured ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={handleRunEmailAutopilot}
                          disabled={busy === 'email-run' || autopilot.email?.batchRunning}
                        >
                          {autopilot.email?.batchRunning ? (
                            <RefreshCw size={14} className="spin" />
                          ) : (
                            <Mail size={14} />
                          )}
                          <span>
                            {autopilot.email?.batchRunning
                              ? 'Sending Email Batch...'
                              : 'Run Email Autopilot Now'}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={autopilot.email?.enabled ? 'btn btn-danger' : 'btn'}
                          onClick={() => handleToggleEmailAutopilot(!autopilot.email?.enabled)}
                          disabled={busy === 'email-auto'}
                        >
                          {autopilot.email?.enabled ? (
                            <>
                              <Square size={13} /> Pause Email Autopilot
                            </>
                          ) : (
                            <>
                              <Zap size={13} /> Resume Email Autopilot
                            </>
                          )}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => setTab('settings')}
                      >
                        <SettingsIcon size={14} /> Configure Email in Settings
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 3-Day Automatic Follow-Ups Card */}
            <div className="card" style={{ marginBottom: 20 }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <h2 className="card-title" style={{ margin: 0 }}>
                      Automatic 3-Day Follow-Ups (Email + WhatsApp)
                    </h2>
                    <span className="pill sent">ACTIVE · EVERY 15 MIN</span>
                  </div>
                  <p className="card-desc" style={{ margin: '5px 0 0' }}>
                    Automatically bumps any lead after {autopilot.followups?.days || 3} days on both Email (within 25/day cap) and WhatsApp — stops automatically if they reply on WhatsApp.
                  </p>
                </div>

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleRunFollowUps}
                  disabled={busy === 'followups'}
                >
                  <RefreshCw size={13} className={busy === 'followups' ? 'spin' : ''} />
                  <span>{busy === 'followups' ? 'Checking...' : 'Check Due Follow-Ups Now'}</span>
                </button>
              </div>

              <div className="chip-row" style={{ marginTop: 14 }}>
                <span className="badge">
                  Scheduled Email: {autopilot.followups?.scheduledEmail || 0}
                </span>
                <span className="badge">
                  Scheduled WhatsApp: {autopilot.followups?.scheduledWa || 0}
                </span>
                <span className="badge">
                  Due Now: {(autopilot.followups?.dueEmail || 0) + (autopilot.followups?.dueWa || 0)}
                </span>
                <span className="badge">
                  Follow-Ups Sent: {(autopilot.followups?.sentEmail || 0) + (autopilot.followups?.sentWa || 0)}
                </span>
                <span className="badge">
                  Replied (Auto-Paused): {autopilot.followups?.replied || 0}
                </span>
              </div>
            </div>

            {/* Live Autopilot Console */}
            <div className="card">
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                <div>
                  <h2 className="card-title">Live Autopilot Activity</h2>
                  <p className="card-desc" style={{ marginBottom: 0 }}>
                    Phase: <strong style={{ color: 'var(--ink)' }}>{autopilot.phase}</strong>
                    {autopilot.nextRunAt ? ` · Next scheduled run: ${autopilot.nextRunAt}` : ''}
                  </p>
                </div>
                <div className="chip-row">
                  <span className="badge">Round: {autopilot.stats?.rounds || 0}</span>
                  <span className="badge">Qualified: {autopilot.stats?.qualified || 0}</span>
                  <span className="badge">Skipped Low-Fit: {autopilot.stats?.disqualified || 0}</span>
                  <span className="badge">Emails: {autopilot.stats?.emailsSent || 0}</span>
                  <span className="badge">WhatsApps: {autopilot.stats?.waSent || 0}</span>
                </div>
              </div>

              <div
                style={{
                  background: 'var(--bg)',
                  border: '1px solid var(--line)',
                  borderRadius: 6,
                  padding: 14,
                  fontFamily: 'var(--mono)',
                  fontSize: '0.75rem',
                  maxHeight: 280,
                  overflowY: 'auto',
                  display: 'grid',
                  gap: 6,
                }}
              >
                {(autopilot.logs || []).length === 0 ? (
                  <div style={{ color: 'var(--dim)' }}>
                    Ready. Link WhatsApp (or configure Resend/SMTP in Settings) and click "Launch Autopilot".
                  </div>
                ) : (
                  autopilot.logs.map((entry, idx) => (
                    <div
                      key={idx}
                      style={{
                        color:
                          entry.level === 'ok'
                            ? 'var(--ok)'
                            : entry.level === 'err'
                              ? 'var(--err)'
                              : entry.level === 'warn'
                                ? 'var(--warn)'
                                : 'var(--muted)',
                      }}
                    >
                      <span style={{ color: 'var(--dim)', marginRight: 8 }}>[{entry.time}]</span>
                      {entry.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                  <h2 className="card-title" style={{ margin: 0 }}>Auto-Find by Niche &amp; City</h2>
                  {autopilot.rotation && (
                    <span className="pill sent">
                      {autopilot.rotation.progressInCurrent}/{autopilot.rotation.everyWaMessages} WA
                    </span>
                  )}
                </div>
                <p className="card-desc">
                  Filters out marketplaces &amp; directories so you get real brand domains. Auto-switches lead type after every 100 WhatsApp messages sent.
                </p>

                {autopilot.rotation && (
                  <div
                    style={{
                      padding: '9px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--line)',
                      background: 'var(--bg)',
                      marginBottom: 14,
                      fontSize: '0.76rem',
                      color: 'var(--muted)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span>
                      Next auto-switch in{' '}
                      <strong style={{ color: 'var(--ink)' }}>
                        {autopilot.rotation.remainingBeforeSwitch} WA
                      </strong>{' '}
                      → {autopilot.rotation.next?.niche} ({autopilot.rotation.next?.city})
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handleNextLeadType}
                      disabled={busy === 'rotate'}
                    >
                      <RefreshCw size={12} className={busy === 'rotate' ? 'spin' : ''} />
                      <span>Switch Now</span>
                    </button>
                  </div>
                )}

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
                        {l.primary_email || 'No email found'}
                        {l.primary_phone ? ` · +${l.primary_phone}` : ''}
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
                            {selectedLead.fit_score > 0 && (
                              <span
                                className={`pill ${
                                  selectedLead.fit_score >= 60 ? 'sent' : 'drafted'
                                }`}
                              >
                                FIT {selectedLead.fit_score}/100
                              </span>
                            )}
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

                      {selectedLead.fit_reason && (
                        <div style={{ marginBottom: 12, fontSize: '0.86rem', lineHeight: 1.55 }}>
                          <strong style={{ color: 'var(--ink)' }}>ICP Fit Verdict: </strong>
                          <span style={{ color: 'var(--muted)' }}>
                            {selectedLead.fit_reason}
                          </span>
                        </div>
                      )}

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
                      {selectedLead.phones?.length > 0 && (
                        <div style={{ marginTop: 12 }}>
                          <div
                            style={{
                              fontFamily: 'var(--mono)',
                              fontSize: '0.68rem',
                              color: 'var(--dim)',
                              marginBottom: 6,
                            }}
                          >
                            FOUND PHONE / WHATSAPP (CLICK TO SELECT)
                          </div>
                          <div className="chip-row">
                            {selectedLead.phones.map((ph) => (
                              <button
                                key={ph}
                                type="button"
                                className={`chip ${editPhone === ph ? 'active' : ''}`}
                                onClick={() => {
                                  setEditPhone(ph);
                                  setComposerView('whatsapp');
                                }}
                              >
                                +{ph}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Email & WhatsApp Composer Card */}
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
                            className={`chip ${composerView === 'email' ? 'active' : ''}`}
                            onClick={() => setComposerView('email')}
                          >
                            Email ({countWords(editBody)}w)
                          </button>
                          <button
                            type="button"
                            className={`chip ${composerView === 'followup' ? 'active' : ''}`}
                            onClick={() => setComposerView('followup')}
                          >
                            3-Day Follow-up ({countWords(editFollowup)}w)
                          </button>
                          <button
                            type="button"
                            className={`chip ${composerView === 'whatsapp' ? 'active' : ''}`}
                            onClick={() => setComposerView('whatsapp')}
                          >
                            WhatsApp DM ({countWords(editWa)}w)
                          </button>
                        </div>
                      </div>

                      {composerView === 'whatsapp' ? (
                        <>
                          <div className="field">
                            <label>WhatsApp Phone Number (auto-adds +91 for 10-digit Indian numbers)</label>
                            <input
                              className="input"
                              value={editPhone}
                              onChange={(e) => setEditPhone(e.target.value)}
                              placeholder="e.g. 917702171207 or 9876543210"
                            />
                          </div>

                          <div className="field">
                            <label>WhatsApp Message</label>
                            <textarea
                              className="textarea"
                              rows={6}
                              value={editWa}
                              onChange={(e) => setEditWa(e.target.value)}
                              placeholder="Click 'Scrape & Draft' or a pitch tone above to generate a custom WhatsApp message..."
                            />
                          </div>

                          <div className="field">
                            <label>Automatic 3-Day WhatsApp Follow-Up ({countWords(editWaFollowup)}w)</label>
                            <textarea
                              className="textarea"
                              rows={3}
                              value={editWaFollowup}
                              onChange={(e) => setEditWaFollowup(e.target.value)}
                              placeholder="Sent automatically 3 days later if they haven't replied..."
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
                              <button
                                type="button"
                                className="btn"
                                onClick={() => {
                                  navigator.clipboard?.writeText(editWa).catch(() => {});
                                  flash('ok', 'Copied WhatsApp message.');
                                }}
                              >
                                <Copy size={14} /> Copy
                              </button>
                            </div>

                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                type="button"
                                className="btn"
                                onClick={() => handleWhatsApp('web')}
                                disabled={busy === 'wa-web' || !editPhone}
                              >
                                <ExternalLink size={14} /> WA Web
                              </button>

                              <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => handleWhatsApp('direct')}
                                disabled={busy === 'wa-direct' || !editPhone}
                              >
                                <MessageCircle size={14} />
                                <span>
                                  {busy === 'wa-direct' ? 'Sending...' : 'Send WhatsApp Directly'}
                                </span>
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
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
                              placeholder="Quick idea for..."
                            />
                          </div>

                          <div className="field">
                            <label>
                              {composerView === 'followup' ? '3-Day Follow-Up Body' : 'Email Body'}
                            </label>
                            <textarea
                              className="textarea"
                              rows={10}
                              value={composerView === 'followup' ? editFollowup : editBody}
                              onChange={(e) =>
                                composerView === 'followup'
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
                        </>
                      )}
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
                    <th>Channel</th>
                    <th>Recipient</th>
                    <th>Subject / Preview</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ color: 'var(--muted)', padding: 28 }}>
                        No emails or WhatsApp messages sent yet.
                      </td>
                    </tr>
                  ) : (
                    logs.map((row) => (
                      <tr key={row.id}>
                        <td style={{ fontFamily: 'var(--mono)', fontSize: '0.74rem', color: 'var(--dim)' }}>
                          {row.sent_at}
                        </td>
                        <td>
                          <span className="pill">{row.channel || 'email'}</span>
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
                <h2 className="card-title">WhatsApp Cloud API (Optional)</h2>
                <p className="card-desc">
                  1-click "Open &amp; Send in WhatsApp" works immediately with zero setup. Only fill this if you want automated sending via Meta WhatsApp Cloud API.
                </p>
                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>Meta Phone Number ID</label>
                    <input
                      className="input"
                      value={settings.wa_phone_number_id || ''}
                      onChange={(e) =>
                        setSettings({ ...settings, wa_phone_number_id: e.target.value })
                      }
                      placeholder="Optional"
                    />
                  </div>
                  <div className="field">
                    <label>Meta Permanent Access Token</label>
                    <input
                      className="input"
                      type="password"
                      value={settings.wa_access_token || ''}
                      onChange={(e) =>
                        setSettings({ ...settings, wa_access_token: e.target.value })
                      }
                      placeholder="Optional"
                    />
                  </div>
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
