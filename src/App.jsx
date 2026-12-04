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
  Briefcase,
  FileText,
  Bell,
  Shield,
  LogOut,
  Users,
  UserPlus,
  Home as HomeIcon,
  ArrowRight,
} from 'lucide-react';

function isNativeMobile() {
  return Boolean(
    typeof window !== 'undefined' &&
      (window.Capacitor?.isNativePlatform?.() || window.location.protocol === 'capacitor:')
  );
}

function getStoredApiBase() {
  return (localStorage.getItem('kiks_api_base') || '').trim().replace(/\/+$/, '');
}

function getStoredPin() {
  return (localStorage.getItem('kiks_access_pin') || '').trim();
}

function getStoredAuthToken() {
  return (localStorage.getItem('kiks_auth_token') || '').trim();
}

async function api(path, options = {}) {
  const base = getStoredApiBase();
  const pin = getStoredPin();
  const token = getStoredAuthToken();
  const url = path.startsWith('http') ? path : `${base}${path}`;
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(pin ? { 'X-Access-Pin': pin } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function countWords(text) {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

/** Extract clean first name from logged-in user's email (fallback to full name or username) */
function getGreetingName(user) {
  if (!user) return '';
  const email = String(user.email || '').trim().toLowerCase();
  const generic = new Set(['admin', 'info', 'contact', 'hello', 'team', 'support', 'sales', 'mail']);
  if (email.includes('@')) {
    const local = email.split('@')[0].split(/[._\-+]/)[0].replace(/[^a-z]/g, '');
    if (local.length >= 2 && !generic.has(local)) {
      return local.charAt(0).toUpperCase() + local.slice(1);
    }
  }
  const full = String(user.name || user.username || '').trim();
  const parts = full.split(/\s+/).filter(Boolean);
  // If formatted like "D Bhumith", use "Bhumith"; otherwise first word
  const pick = parts.length > 1 && parts[0].length <= 2 ? parts[1] : parts[0] || '';
  return pick ? pick.charAt(0).toUpperCase() + pick.slice(1) : '';
}

function getTimeGreeting() {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function App() {
  const [tab, setTab] = useState('home');
  const [serverUrl, setServerUrl] = useState(() => getStoredApiBase());
  const [accessPin, setAccessPin] = useState(() => getStoredPin());
  const [needsConnect, setNeedsConnect] = useState(() => isNativeMobile() && !getStoredApiBase());
  const [connectError, setConnectError] = useState('');

  // Multi-user Auth + Admin state
  const [authChecked, setAuthChecked] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'admin' | 'register'
  const [authLogin, setAuthLogin] = useState('bhumith');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authError, setAuthError] = useState('');
  const [showServerConfigInLogin, setShowServerConfigInLogin] = useState(false);

  const [adminData, setAdminData] = useState({
    users: [],
    activities: [],
    summary: { totalUsers: 0, activeToday: 0, totalActionsToday: 0, totalActionsAll: 0 },
  });
  const [adminFilterUser, setAdminFilterUser] = useState('all');
  const [newUserForm, setNewUserForm] = useState({
    username: '',
    name: '',
    email: '',
    password: '',
    role: 'member',
  });

  // Home Command Center quick audit & filter state
  const [quickAuditUrl, setQuickAuditUrl] = useState('');
  const [homeLeadFilter, setHomeLeadFilter] = useState('all'); // 'all' | 'fit80' | 'email' | 'wa'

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
  const [sourceType, setSourceType] = useState('web'); // 'web' | 'no_website' | 'us_launches'
  const [limit, setLimit] = useState(6);
  const [bulkUrls, setBulkUrls] = useState('https://www.uniq-you.com');

  // CRM Pipeline & Hot Replies state
  const [crmFilter, setCrmFilter] = useState('active'); // 'active' | 'replied' | 'call_booked' | 'proposal_sent' | 'won' | 'all'
  const [crmStage, setCrmStage] = useState('cold');
  const [crmDealValue, setCrmDealValue] = useState(0);
  const [crmCurrency, setCrmCurrency] = useState('INR');
  const [crmCallAt, setCrmCallAt] = useState('');
  const [crmCallNotes, setCrmCallNotes] = useState('');
  const [crmSuggestedReply, setCrmSuggestedReply] = useState('');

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

  const loadAdmin = useCallback(
    async (filterUsername = adminFilterUser) => {
      if (currentUser?.role !== 'admin') return;
      try {
        const res = await api(
          `/api/admin/overview?username=${encodeURIComponent(filterUsername || 'all')}`
        );
        setAdminData(res);
      } catch (err) {
        flash('err', err.message);
      }
    },
    [adminFilterUser, currentUser?.role, flash]
  );

  const loadAll = useCallback(async () => {
    if (needsConnect || !currentUser) return;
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
      if (err.status === 401) {
        localStorage.removeItem('kiks_auth_token');
        setCurrentUser(null);
        setAuthError('Session expired. Please sign in again.');
        return;
      }
      flash('err', err.message);
    }
  }, [currentUser, flash, needsConnect, selectedId]);

  // Verify existing session token on app boot
  useEffect(() => {
    if (needsConnect) return;
    let alive = true;
    (async () => {
      try {
        const status = await api('/api/auth/status');
        if (!alive) return;
        if (status.authenticated && status.user) {
          setCurrentUser(status.user);
        } else {
          setCurrentUser(null);
        }
      } catch {
        if (alive) setCurrentUser(null);
      } finally {
        if (alive) setAuthChecked(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [needsConnect]);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    setBusy('auth');
    try {
      const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
      const cleanPin = accessPin.trim();
      localStorage.setItem('kiks_api_base', cleanUrl);
      localStorage.setItem('kiks_access_pin', cleanPin);

      const res =
        authMode === 'register'
          ? await api('/api/auth/register', {
              method: 'POST',
              body: JSON.stringify({
                username: authLogin,
                name: authName || authLogin,
                email: authEmail,
                password: authPassword,
              }),
            })
          : await api('/api/auth/login', {
              method: 'POST',
              body: JSON.stringify({
                login: authLogin,
                password: authPassword,
                adminLogin: authMode === 'admin',
              }),
            });

      localStorage.setItem('kiks_auth_token', res.token);
      setCurrentUser(res.user);
      setAuthPassword('');
      setAuthChecked(true);
      setNeedsConnect(false);
      if (authMode === 'admin' && res.user?.role === 'admin') {
        setTab('admin');
      }
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleLogout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    localStorage.removeItem('kiks_auth_token');
    setCurrentUser(null);
    setSettings(null);
    setTab('autopilot');
  };

  const handleSelectLeadType = async (idx) => {
    setBusy('rotate');
    try {
      const st = await api('/api/autopilot/rotation/select', {
        method: 'POST',
        body: JSON.stringify({ index: Number(idx) }),
      });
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
          `Active lead target set to "${st.rotation.current.niche}" (${st.rotation.current.city}).`
        );
      }
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleQuickAuditUrl = async (e) => {
    e.preventDefault();
    if (!quickAuditUrl.trim()) return;
    setBusy('quick-audit');
    setBanner(null);
    try {
      const res = await api('/api/leads/import', {
        method: 'POST',
        body: JSON.stringify({ urls: quickAuditUrl.trim(), niche: query, city }),
      });
      if (res.leads?.length) {
        const target = res.leads[0];
        await api(`/api/leads/${target.id}/analyze`, {
          method: 'POST',
          body: JSON.stringify({ tone: 'short' }),
        });
        await loadAll();
        setQuickAuditUrl('');
        setSelectedId(target.id);
        setTab('queue');
        flash('ok', `Live site audit & pitches drafted for ${target.domain}!`);
      } else {
        flash('err', 'Enter a valid website URL (e.g. houseofmasaba.com).');
      }
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleClearAllLogs = async () => {
    if (!window.confirm('Clear all entries from Sent Log? This cannot be undone.')) return;
    setBusy('clear-logs');
    try {
      await api('/api/logs', { method: 'DELETE' });
      await loadAll();
      flash('ok', 'All sent logs cleared.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleClearAllLeads = async () => {
    if (!window.confirm('Clear all leads from Review Queue? This cannot be undone.')) return;
    setBusy('clear-leads');
    try {
      await api('/api/leads', { method: 'DELETE' });
      setSelectedId(null);
      await loadAll();
      flash('ok', 'Review Queue cleared.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleMarkPotentialClient = async (leadId) => {
    setBusy(`potential-${leadId}`);
    try {
      await api(`/api/leads/${leadId}/mark-potential`, {
        method: 'POST',
        body: JSON.stringify({ intent: 'hot' }),
      });
      await loadAll();
      setTab('crm');
      setSelectedId(leadId);
      flash('ok', 'Added to Potential Clients!');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleAdminCreateUser = async (e) => {
    e.preventDefault();
    setBusy('admin-create');
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(newUserForm),
      });
      setNewUserForm({ username: '', name: '', email: '', password: '', role: 'member' });
      await loadAdmin(adminFilterUser);
      flash('ok', 'Team user account created.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleAdminUpdateUser = async (id, patch) => {
    setBusy(`admin-user-${id}`);
    try {
      await api(`/api/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadAdmin(adminFilterUser);
      flash('ok', 'User updated.');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleAdminDeleteUser = async (id, username) => {
    if (!window.confirm(`Delete user "${username}"?`)) return;
    setBusy(`admin-del-${id}`);
    try {
      await api(`/api/admin/users/${id}`, { method: 'DELETE' });
      await loadAdmin(adminFilterUser);
      flash('ok', `Deleted user "${username}".`);
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleAdminClearActivity = async () => {
    if (!window.confirm('Clear the team activity audit log?')) return;
    await api('/api/admin/activity', { method: 'DELETE' });
    await loadAdmin(adminFilterUser);
    flash('ok', 'Team activity log cleared.');
  };

  const handleSaveConnection = async (e) => {
    e?.preventDefault?.();
    setConnectError('');
    setBusy('connect');
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    const cleanPin = accessPin.trim();
    localStorage.setItem('kiks_api_base', cleanUrl);
    localStorage.setItem('kiks_access_pin', cleanPin);
    try {
      const auth = await api('/api/auth/status');
      if (auth.pinRequired && !auth.pinValid) {
        setConnectError('Incorrect Team Access PIN. Please check and try again.');
        setNeedsConnect(true);
        return;
      }
      setNeedsConnect(false);
      flash('ok', `Connected to ${cleanUrl || window.location.origin}`);
    } catch (err) {
      setConnectError(`Could not reach server (${err.message}). Verify the Server URL is online.`);
      setNeedsConnect(true);
    } finally {
      setBusy('');
    }
  };

  useEffect(() => {
    if (currentUser) loadAll();
  }, [currentUser, loadAll]);

  // Auto-load Admin overview whenever switching to Admin tab or changing user filter
  useEffect(() => {
    if (tab === 'admin' && currentUser?.role === 'admin') {
      loadAdmin(adminFilterUser);
    }
  }, [tab, currentUser?.role, adminFilterUser, loadAdmin]);

  // Auto-retry loading settings if Settings tab opened during a brief server restart (never stays blank!)
  useEffect(() => {
    if (tab === 'settings' && currentUser && !settings) {
      const t = setTimeout(() => {
        loadAll();
      }, 1500);
      return () => clearTimeout(t);
    }
  }, [tab, currentUser, settings, loadAll]);

  // Live polling while Autopilot is running or WhatsApp QR is connecting/displayed
  useEffect(() => {
    if (!currentUser) return;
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
    setCrmStage(selectedLead.pipeline_stage || 'cold');
    setCrmDealValue(selectedLead.deal_value || 0);
    setCrmCurrency(selectedLead.deal_currency || 'INR');
    setCrmCallAt(selectedLead.call_at || '');
    setCrmCallNotes(selectedLead.call_notes || '');
    setCrmSuggestedReply(selectedLead.suggested_reply || '');
  }, [selectedLead?.id, selectedLead?.updated_at]);

  const handleSaveCrm = async () => {
    if (!selectedLead) return;
    setBusy('crm-save');
    try {
      await api(`/api/leads/${selectedLead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          pipeline_stage: crmStage,
          deal_value: Number(crmDealValue) || 0,
          deal_currency: crmCurrency,
          call_at: crmCallAt,
          call_notes: crmCallNotes,
          suggested_reply: crmSuggestedReply,
        }),
      });
      await loadAll();
      flash('ok', `CRM deal info saved for ${selectedLead.name}.`);
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleSendCrmReply = async () => {
    if (!selectedLead) return;
    setBusy('crm-reply');
    try {
      await api(`/api/leads/${selectedLead.id}/reply-whatsapp`, {
        method: 'POST',
        body: JSON.stringify({ message: crmSuggestedReply }),
      });
      await loadAll();
      flash('ok', `WhatsApp reply sent to ${selectedLead.name}!`);
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleGenerateTeardown = async (leadId) => {
    setBusy(`teardown-${leadId}`);
    try {
      const res = await api(`/api/leads/${leadId}/teardown`, { method: 'POST' });
      await loadAll();
      const fullUrl = `${getStoredApiBase()}${res.url}`;
      window.open(fullUrl, '_blank', 'noopener,noreferrer');
      flash('ok', 'Branded 1-page Kiks Studios Teardown generated & opened (click Save as PDF to share).');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleGenerateProposal = async (leadId) => {
    setBusy(`proposal-${leadId}`);
    try {
      const res = await api(`/api/leads/${leadId}/proposal`, {
        method: 'POST',
        body: JSON.stringify({
          call_notes: crmCallNotes,
          currency: crmCurrency,
          budget_hint: crmDealValue ? `${crmCurrency === 'USD' ? '$' : '₹'}${crmDealValue}` : '',
        }),
      });
      await loadAll();
      const fullUrl = `${getStoredApiBase()}${res.url}`;
      window.open(fullUrl, '_blank', 'noopener,noreferrer');
      flash('ok', 'Kiks Studios Proposal & Staged-Payment Quote generated & opened!');
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleSendDigestNow = async () => {
    setBusy('digest');
    try {
      const res = await api('/api/digest/send', { method: 'POST' });
      flash('ok', `Daily digest sent on WhatsApp to ${res.to}!`);
    } catch (err) {
      flash('err', err.message);
    } finally {
      setBusy('');
    }
  };

  const handleDiscover = async (e) => {
    e.preventDefault();
    setBusy('discover');
    setBanner(null);
    try {
      const res = await api('/api/leads/discover', {
        method: 'POST',
        body: JSON.stringify({ query, city, limit: Number(limit), sourceType }),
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

  if (needsConnect) {
    return (
      <div className="connect-overlay">
        <form className="connect-card" onSubmit={handleSaveConnection}>
          <div style={{ marginBottom: 18 }}>
            <div className="brand-title" style={{ fontSize: '1.2rem' }}>
              Kiks Outreach
            </div>
            <div className="brand-sub" style={{ marginTop: 4 }}>
              CONNECT TO YOUR 24/7 STUDIO SERVER
            </div>
          </div>

          <p className="card-desc">
            Enter your Kiks Outreach cloud URL (Railway / Render / VPS) or local Wi-Fi server URL. Leave URL blank if opened directly from your server.
          </p>

          {connectError && (
            <div className="banner err" style={{ marginBottom: 14 }}>
              <span>{connectError}</span>
            </div>
          )}

          <div className="field">
            <label>Server URL</label>
            <input
              className="input"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://kiks-outreach.up.railway.app"
            />
          </div>

          <div className="field">
            <label>Team Access PIN (if enabled on server)</label>
            <input
              className="input"
              type="password"
              value={accessPin}
              onChange={(e) => setAccessPin(e.target.value)}
              placeholder="Leave blank if none"
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={busy === 'connect'}
          >
            {busy === 'connect' ? 'Connecting...' : 'Connect to Kiks Outreach'}
          </button>
        </form>
      </div>
    );
  }

  if (!authChecked) {
    return (
      <div className="connect-overlay">
        <div className="connect-card" style={{ textAlign: 'center', color: 'var(--muted)' }}>
          Loading Kiks Outreach...
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="connect-overlay">
        <form className="connect-card" onSubmit={handleAuthSubmit}>
          <div style={{ marginBottom: 18 }}>
            <div className="brand-title" style={{ fontSize: '1.2rem' }}>
              Kiks Outreach
            </div>
            <div className="brand-sub" style={{ marginTop: 4 }}>
              KIKS STUDIOS · TEAM LOGIN
            </div>
          </div>

          <div className="chip-row" style={{ marginBottom: 16 }}>
            <button
              type="button"
              className={`chip ${authMode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setAuthMode('login');
                setAuthError('');
              }}
            >
              Member Login
            </button>
            <button
              type="button"
              className={`chip ${authMode === 'admin' ? 'active' : ''}`}
              onClick={() => {
                setAuthMode('admin');
                setAuthError('');
              }}
            >
              Admin Login
            </button>
            <button
              type="button"
              className={`chip ${authMode === 'register' ? 'active' : ''}`}
              onClick={() => {
                setAuthMode('register');
                setAuthError('');
              }}
            >
              Create Account
            </button>
          </div>

          {authError && (
            <div className="banner err" style={{ marginBottom: 14 }}>
              <span>{authError}</span>
            </div>
          )}

          <div className="field">
            <label>{authMode === 'register' ? 'Username' : 'Username or Email'}</label>
            <input
              className="input"
              value={authLogin}
              onChange={(e) => setAuthLogin(e.target.value)}
              placeholder={authMode === 'register' ? 'e.g. bhumith' : 'bhumith'}
              required
            />
          </div>

          {authMode === 'register' && (
            <>
              <div className="field">
                <label>Full Name</label>
                <input
                  className="input"
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="D Bhumith"
                  required
                />
              </div>
              <div className="field">
                <label>Email</label>
                <input
                  className="input"
                  type="email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="bhumith@kiksstudios.com"
                />
              </div>
            </>
          )}

          <div className="field">
            <label>Password</label>
            <input
              className="input"
              type="password"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder={authMode === 'register' ? 'Min 4 characters' : 'Enter password'}
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%', marginBottom: 12 }}
            disabled={busy === 'auth'}
          >
            {busy === 'auth'
              ? 'Please wait...'
              : authMode === 'register'
                ? 'Create Team Account'
                : authMode === 'admin'
                  ? 'Sign In as Authorized Admin'
                  : 'Sign In'}
          </button>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.74rem', color: 'var(--dim)' }}>
            <span>
              {authMode === 'admin'
                ? 'Only authorized admin accounts can sign in here'
                : 'New accounts join as Member until authorized'}
            </span>
            <button
              type="button"
              style={{ background: 'none', border: 0, color: 'var(--muted)', cursor: 'pointer', fontSize: '0.74rem' }}
              onClick={() => setShowServerConfigInLogin((v) => !v)}
            >
              {showServerConfigInLogin ? 'Hide Server URL' : 'Server URL'}
            </button>
          </div>

          {showServerConfigInLogin && (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
              <div className="field">
                <label>Backend Server URL (Optional)</label>
                <input
                  className="input"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="Blank = current server"
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Cloud Team PIN (Optional)</label>
                <input
                  className="input"
                  type="password"
                  value={accessPin}
                  onChange={(e) => setAccessPin(e.target.value)}
                  placeholder="Only if ACCESS_PIN is set"
                />
              </div>
            </div>
          )}
        </form>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {/* Mobile Sticky Top Header */}
      <header className="mobile-topbar">
        <div>
          <div className="mobile-topbar-title">Kiks Outreach</div>
        </div>
        <div className="mobile-topbar-meta">
          <span>
            <span
              className={`dot ${
                autopilot.whatsapp?.status === 'connected' ? 'ok' : 'warn'
              }`}
            />
            WA {stats.waSentToday || 0}
          </span>
          <span>
            <span className={`dot ${stats.mailerReady ? 'ok' : 'warn'}`} />
            Mail {stats.sentToday || 0}/{stats.dailyLimit || 25}
          </span>
        </div>
      </header>

      <aside className="sidebar">
        <div>
          <div className="brand">
            <div className="brand-title">Kiks Outreach</div>
            <div className="brand-sub">KIKSSTUDIOS LLP · AI ENGINE</div>
          </div>

          <nav className="nav">
            <button
              type="button"
              className={`nav-btn ${tab === 'home' ? 'active' : ''}`}
              onClick={() => setTab('home')}
            >
              <span className="nav-left">
                <HomeIcon size={15} /> Home
              </span>
            </button>

            <button
              type="button"
              className={`nav-btn ${tab === 'autopilot' ? 'active' : ''}`}
              onClick={() => setTab('autopilot')}
            >
              <span className="nav-left">
                <Zap size={15} /> Autopilot
              </span>
              {autopilot.running && <span className="dot ok" style={{ marginRight: 0 }} />}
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
              className={`nav-btn ${tab === 'crm' ? 'active' : ''}`}
              onClick={() => setTab('crm')}
            >
              <span className="nav-left">
                <Briefcase size={15} /> Potential Clients
              </span>
              <span className="badge">
                {leads.filter((l) => l.replied_at || (l.pipeline_stage && l.pipeline_stage !== 'cold')).length}
              </span>
            </button>

            <button
              type="button"
              className={`nav-btn ${tab === 'logs' ? 'active' : ''}`}
              onClick={() => setTab('logs')}
            >
              <span className="nav-left">
                <Send size={15} /> Sent Log
              </span>
              <span className="badge">{logs.length || 0}</span>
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

            {currentUser?.role === 'admin' && (
              <button
                type="button"
                className={`nav-btn ${tab === 'admin' ? 'active' : ''}`}
                onClick={() => setTab('admin')}
              >
                <span className="nav-left">
                  <Shield size={15} /> Admin
                </span>
                <span className="pill sent">ADMIN</span>
              </button>
            )}
          </nav>
        </div>

        <div className="sidebar-foot">
          <div className="status-row" style={{ paddingBottom: 6, borderBottom: '1px solid var(--line)' }}>
            <span style={{ color: 'var(--ink)', fontWeight: 600 }}>
              {currentUser?.username} ({currentUser?.role})
            </span>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign out"
              style={{
                background: 'none',
                border: 0,
                color: 'var(--muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: '0.7rem',
              }}
            >
              <LogOut size={12} /> Logout
            </button>
          </div>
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
            HOME: COMMAND CENTER / OUTREACH OVERVIEW
           ============================================================ */}
        {tab === 'home' && (() => {
          const greetName = getGreetingName(currentUser);
          const timeGreet = getTimeGreeting();
          const emailCap = Number(stats.dailyLimit || 25);
          const waCap = Number(stats.dailyWaLimit || 25);
          const emailToday = Number(stats.sentToday || 0);
          const waToday = Number(stats.waSentToday || 0);
          const totalSentToday = emailToday + waToday;

          const scoredLeads = leads.filter((l) => Number(l.fit_score) > 0);
          const avgFit =
            scoredLeads.length > 0
              ? Math.round(
                  scoredLeads.reduce((s, l) => s + Number(l.fit_score || 0), 0) /
                    scoredLeads.length
                )
              : 0;
          const highFitCount = leads.filter((l) => Number(l.fit_score) >= 80).length;
          const skippedCount = leads.filter((l) => l.status === 'skipped').length;
          const skippedPct =
            leads.length > 0 ? Math.round((skippedCount / leads.length) * 100) : 0;
          const auditedCount = leads.filter(
            (l) => (l.audit_signals && l.audit_signals.length > 0) || l.usp_summary
          ).length;

          const activeTarget = autopilot.rotation?.current || {
            niche: autoForm.niche || 'D2C clothing brands',
            city: autoForm.city || 'Bengaluru',
          };
          const rotationList = autopilot.rotation?.all || [];
          const scheduledFollowups =
            (autopilot.followups?.scheduledEmail || 0) +
            (autopilot.followups?.scheduledWa || 0);

          const filteredPriority = [...leads]
            .filter((l) => {
              if (homeLeadFilter === 'fit80') return Number(l.fit_score) >= 80;
              if (homeLeadFilter === 'email') return Boolean(l.primary_email);
              if (homeLeadFilter === 'wa') return Boolean(l.primary_phone);
              return true;
            })
            .sort((a, b) => Number(b.fit_score || 0) - Number(a.fit_score || 0))
            .slice(0, 5);

          const recentItems = [
            ...(logs || []).slice(0, 5).map((row) => ({
              dot: row.status === 'sent' ? 'ok' : 'warn',
              title: `${row.channel === 'whatsapp' ? 'WhatsApp DM' : row.channel === 'email' ? 'Cold Email' : row.channel || 'Message'} ${row.status === 'sent' ? 'sent to' : 'logged for'} ${row.to_email}`,
              sub: `${row.subject || ''} · ${row.sent_at || ''}`,
            })),
            ...(autopilot.logs || []).slice(0, 5).map((entry) => ({
              dot: entry.level === 'ok' ? 'ok' : entry.level === 'warn' ? 'warn' : 'dim',
              title: entry.message,
              sub: entry.time || '',
            })),
          ].slice(0, 5);

          return (
            <>
              {/* Top Active Lead Target Banner + Switcher Dropdown */}
              <div className="home-target-bar">
                <div className="home-target-left">
                  <span className="dot ok" style={{ marginRight: 2 }} />
                  <span>
                    Active lead target: <strong>&ldquo;{activeTarget.niche}&rdquo;</strong> ({activeTarget.city})
                  </span>
                </div>
                {rotationList.length > 0 && (
                  <select
                    className="home-target-select"
                    value={autopilot.rotation?.currentIndex ?? 0}
                    onChange={(e) => handleSelectLeadType(e.target.value)}
                    disabled={busy === 'rotate'}
                  >
                    {rotationList.map((item, idx) => (
                      <option key={idx} value={idx}>
                        {item.niche} ({item.city})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Command Center Header + Personalized Email-Based Greeting */}
              <div className="page-head">
                <div>
                  <div className="home-greeting-kicker">
                    <span>COMMAND CENTER</span>
                    {greetName && (
                      <span className="home-greeting-pill">
                        {timeGreet}, {greetName}
                      </span>
                    )}
                  </div>
                  <h1 className="page-title" style={{ marginTop: 6, fontSize: '1.75rem' }}>
                    Outreach Overview
                  </h1>
                  <p className="page-sub">
                    Monitor high-fit Bengaluru &amp; US leads, run live site audits, and dispatch today&rsquo;s Email &amp; WhatsApp queue.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {currentUser?.role === 'admin' && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setTab('admin')}
                    >
                      <Shield size={14} /> Admin Panel
                    </button>
                  )}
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
                    <span>{busy === 'analyze-all' ? 'Analyzing...' : 'Analyze All New'}</span>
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

              {/* 4-Column KPI Row */}
              <div className="home-kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>REVIEW QUEUE</span>
                    <span style={{ color: 'var(--warn)' }}>DRAFTED</span>
                  </div>
                  <div className="kpi-value">{leads.length}</div>
                  <div className="kpi-foot">{highFitCount} high-fit (≥ 80) ready</div>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>SENT TODAY</span>
                    <span style={{ color: 'var(--ok)' }}>ACTIVE</span>
                  </div>
                  <div className="kpi-value">{totalSentToday}</div>
                  <div className="kpi-foot">
                    {emailToday}/{emailCap} Email · {waToday}/{waCap} WhatsApp
                  </div>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>AVG ICP FIT</span>
                    <span>GEMINI</span>
                  </div>
                  <div className="kpi-value">
                    {avgFit}
                    <span className="kpi-value-sub">/100</span>
                  </div>
                  <div className="kpi-foot" style={{ color: 'var(--ok)' }}>
                    {skippedPct}% flagged low-fit saved
                  </div>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span>AUDITED SITES</span>
                    <span>LIVE</span>
                  </div>
                  <div className="kpi-value">{auditedCount}</div>
                  <div className="kpi-foot">Speed, stack &amp; reels scanned</div>
                </div>
              </div>

              {/* Quick Brand Audit & Draft Bar */}
              <form className="card" onSubmit={handleQuickAuditUrl} style={{ marginBottom: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                  <h2 className="card-title" style={{ margin: 0 }}>Quick Brand Audit &amp; Draft</h2>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: '0.72rem', color: 'var(--dim)' }}>
                    Powered by Gemini AI
                  </span>
                </div>
                <p className="card-desc" style={{ marginBottom: 14 }}>
                  Drop any D2C storefront URL to run a live site audit, score ICP fit, and generate pitches immediately.
                </p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 220 }}
                    value={quickAuditUrl}
                    onChange={(e) => setQuickAuditUrl(e.target.value)}
                    placeholder="https://brandstore.in — e.g. houseofmasaba.com"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy === 'quick-audit' || !quickAuditUrl.trim()}
                  >
                    {busy === 'quick-audit' ? (
                      <RefreshCw size={14} className="spin" />
                    ) : (
                      <Sparkles size={14} />
                    )}
                    <span>{busy === 'quick-audit' ? 'Auditing...' : 'Scrape & Draft'}</span>
                  </button>
                </div>
              </form>

              {/* Main 2-Column Command Workspace */}
              <div className="home-main-grid">
                <div>
                  {/* Priority Leads Ready to Review */}
                  <div className="card">
                    <h2 className="card-title">Priority Leads Ready to Review</h2>
                    <p className="card-desc" style={{ marginBottom: 14 }}>
                      Sorted by ICP Fit score so you pitch best-fit D2C brands first.
                    </p>

                    <div className="chip-row" style={{ marginBottom: 12 }}>
                      {[
                        ['all', 'All'],
                        ['fit80', 'Fit 80+'],
                        ['email', 'Has Email'],
                        ['wa', 'Has WA'],
                      ].map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`chip ${homeLeadFilter === key ? 'active' : ''}`}
                          onClick={() => setHomeLeadFilter(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {filteredPriority.length === 0 ? (
                      <div style={{ padding: '26px 0', color: 'var(--muted)', fontSize: '0.86rem' }}>
                        No leads queued yet. Drop a URL above, run <strong>Discover Leads</strong>, or launch <strong>Autopilot</strong> to populate high-fit leads.
                      </div>
                    ) : (
                      <div>
                        {filteredPriority.map((lead) => (
                          <div key={lead.id} className="priority-row">
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: '0.94rem' }}>{lead.name}</strong>
                                {Number(lead.fit_score) > 0 && (
                                  <span className="pill sent">FIT {lead.fit_score}/100</span>
                                )}
                                <span
                                  className={`pill ${
                                    lead.status === 'sent'
                                      ? 'sent'
                                      : lead.status === 'drafted'
                                        ? 'drafted'
                                        : ''
                                  }`}
                                >
                                  {lead.status}
                                </span>
                              </div>
                              <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 4 }}>
                                {lead.pitch_angle || lead.usp_summary || 'Ready to analyze & draft'}
                              </div>
                              <div style={{ fontFamily: 'var(--mono)', fontSize: '0.72rem', color: 'var(--dim)', marginTop: 5 }}>
                                {lead.domain}
                                {lead.primary_email ? ` · ${lead.primary_email}` : ''}
                                {lead.primary_phone ? ` · +${lead.primary_phone}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setSelectedId(lead.id);
                                setTab('queue');
                              }}
                            >
                              Review Draft
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        paddingTop: 14,
                        marginTop: 4,
                        borderTop: '1px solid var(--line)',
                        fontSize: '0.78rem',
                        color: 'var(--dim)',
                      }}
                    >
                      <span>
                        Showing {filteredPriority.length} priority leads of {leads.length} queued
                      </span>
                      <button
                        type="button"
                        onClick={() => setTab('queue')}
                        style={{
                          background: 'none',
                          border: 0,
                          color: 'var(--ink)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        Open Full Review Queue <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>

                  {/* 3 Quick Action Shortcut Cards */}
                  <div className="home-shortcuts">
                    <button
                      type="button"
                      className="shortcut-card"
                      onClick={() => setTab('autopilot')}
                    >
                      <div className="kpi-top">
                        <span style={{ color: 'var(--ok)' }}>AUTOPILOT</span>
                        <ArrowRight size={13} />
                      </div>
                      <strong style={{ fontSize: '0.94rem' }}>Run Daily Batch</strong>
                      <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        Auto-scrape, score ICP fit &amp; draft pitches for fresh leads.
                      </span>
                    </button>

                    <button
                      type="button"
                      className="shortcut-card"
                      onClick={() => setTab('discover')}
                    >
                      <div className="kpi-top">
                        <span>DISCOVER</span>
                        <ArrowRight size={13} />
                      </div>
                      <strong style={{ fontSize: '0.94rem' }}>Find D2C Brands</strong>
                      <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        Search Bengaluru &amp; US niches, Linktree, or startup launches.
                      </span>
                    </button>

                    <button
                      type="button"
                      className="shortcut-card"
                      onClick={() => setTab('crm')}
                    >
                      <div className="kpi-top">
                        <span style={{ color: 'var(--warn)' }}>FOLLOW-UPS</span>
                        <ArrowRight size={13} />
                      </div>
                      <strong style={{ fontSize: '0.94rem' }}>3-Day Nudges</strong>
                      <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        {scheduledFollowups} sent leads queued for 3-day follow-up &amp; replies.
                      </span>
                    </button>
                  </div>
                </div>

                {/* Right Column: Channel Readiness + Recent Activity */}
                <div style={{ display: 'grid', gap: 18 }}>
                  <div className="card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                      <h2 className="card-title" style={{ margin: 0 }}>Channel Readiness</h2>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: '0.67rem', color: 'var(--dim)' }}>
                        LIVE STATUS
                      </span>
                    </div>

                    <div style={{ display: 'grid', gap: 10 }}>
                      <div className="channel-mini">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.84rem', display: 'flex', alignItems: 'center' }}>
                            <span className={`dot ${stats.hasGeminiKey ? 'ok' : 'warn'}`} />
                            Gemini AI Engine
                          </div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--dim)', marginTop: 2 }}>
                            Audit &amp; 3-angle pitch drafting
                          </div>
                        </div>
                        {stats.hasGeminiKey ? (
                          <span style={{ fontFamily: 'var(--mono)', fontSize: '0.74rem', color: 'var(--ok)' }}>
                            Ready
                          </span>
                        ) : (
                          <button type="button" className="btn btn-sm" onClick={() => setTab('settings')}>
                            Setup
                          </button>
                        )}
                      </div>

                      <div className="channel-mini">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.84rem', display: 'flex', alignItems: 'center' }}>
                            <span className={`dot ${stats.mailerReady ? 'ok' : 'warn'}`} />
                            {stats.emailProvider === 'resend' ? 'Resend API / SMTP' : 'Gmail / SMTP'}
                          </div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--dim)', marginTop: 2 }}>
                            {stats.mailerReady ? 'Verified sender active' : 'Configure key for Email'}
                          </div>
                        </div>
                        {stats.mailerReady ? (
                          <span style={{ fontFamily: 'var(--mono)', fontSize: '0.74rem', color: 'var(--ok)' }}>
                            Ready
                          </span>
                        ) : (
                          <button type="button" className="btn btn-sm" onClick={() => setTab('settings')}>
                            Setup
                          </button>
                        )}
                      </div>

                      <div className="channel-mini">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.84rem', display: 'flex', alignItems: 'center' }}>
                            <span
                              className={`dot ${
                                autopilot.whatsapp?.status === 'connected' || stats.hasWaCloud
                                  ? 'ok'
                                  : 'warn'
                              }`}
                            />
                            WhatsApp Session
                          </div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--dim)', marginTop: 2 }}>
                            {autopilot.whatsapp?.status === 'connected'
                              ? `+${autopilot.whatsapp.mePhone}`
                              : 'Scan QR to resume'}
                          </div>
                        </div>
                        {autopilot.whatsapp?.status === 'connected' ? (
                          <span style={{ fontFamily: 'var(--mono)', fontSize: '0.74rem', color: 'var(--ok)' }}>
                            Linked
                          </span>
                        ) : (
                          <button type="button" className="btn btn-sm" onClick={() => setTab('autopilot')}>
                            Scan QR
                          </button>
                        )}
                      </div>
                    </div>

                    <div style={{ marginTop: 18, display: 'grid', gap: 14 }}>
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                          <span style={{ color: 'var(--muted)' }}>Email Daily Cap</span>
                          <span style={{ fontFamily: 'var(--mono)' }}>
                            {emailToday} / {emailCap}
                          </span>
                        </div>
                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{
                              width: `${Math.min(100, Math.round((emailToday / Math.max(1, emailCap)) * 100))}%`,
                              background: 'var(--ink)',
                            }}
                          />
                        </div>
                      </div>

                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                          <span style={{ color: 'var(--muted)' }}>WhatsApp Daily Cap</span>
                          <span style={{ fontFamily: 'var(--mono)', color: 'var(--ok)' }}>
                            {waToday} / {waCap}
                          </span>
                        </div>
                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{
                              width: `${Math.min(100, Math.round((waToday / Math.max(1, waCap)) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Recent Activity */}
                  <div className="card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                      <h2 className="card-title" style={{ margin: 0 }}>Recent Activity</h2>
                      <button
                        type="button"
                        onClick={() => setTab('logs')}
                        style={{
                          background: 'none',
                          border: 0,
                          color: 'var(--muted)',
                          fontSize: '0.76rem',
                          cursor: 'pointer',
                        }}
                      >
                        Sent Log →
                      </button>
                    </div>

                    {recentItems.length === 0 ? (
                      <div style={{ fontSize: '0.8rem', color: 'var(--dim)', padding: '12px 0' }}>
                        No outreach activity yet. Start Autopilot or audit a URL to see live events here.
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gap: 14 }}>
                        {recentItems.map((item, idx) => (
                          <div key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                            <span
                              className={`dot ${item.dot === 'ok' ? 'ok' : item.dot === 'warn' ? 'warn' : ''}`}
                              style={{
                                marginTop: 6,
                                marginRight: 0,
                                flexShrink: 0,
                                background: item.dot === 'dim' ? 'var(--dim)' : undefined,
                              }}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: '0.82rem', fontWeight: 500, lineHeight: 1.35 }}>
                                {item.title}
                              </div>
                              <div style={{ fontFamily: 'var(--mono)', fontSize: '0.7rem', color: 'var(--dim)', marginTop: 3 }}>
                                {item.sub}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          );
        })()}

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
                  Hunts emerging brands needing custom websites, reels/media, branding, or SEO/GEO. Skips blogs &amp; agencies automatically. Both Email and WhatsApp are strictly capped at 25/day.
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
                    <span>Auto-send WhatsApp DM directly (strict 25/day safety cap)</span>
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
                      Scan once with WhatsApp on your phone (Linked Devices → Link a Device). Your session stays saved locally so Autopilot sends WhatsApp DMs directly — strictly capped at 25/day to protect your number.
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
                  <label>Lead Source Mode (High-Intent Hunting)</label>
                  <select
                    className="select"
                    value={sourceType}
                    onChange={(e) => setSourceType(e.target.value)}
                  >
                    <option value="web">Early-Stage Brand Websites (Bengaluru &amp; US)</option>
                    <option value="no_website">No-Website / Linktree / Carrd / IG Hunter</option>
                    <option value="us_launches">Daily US Startup Launches &amp; Vibe-Coded MVPs</option>
                  </select>
                </div>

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
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {leads.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={handleClearAllLeads}
                    disabled={busy === 'clear-leads'}
                  >
                    <Trash2 size={14} />
                    <span>{busy === 'clear-leads' ? 'Clearing...' : 'Clear Queue'}</span>
                  </button>
                )}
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

                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy === `potential-${selectedLead.id}`}
                            onClick={() => handleMarkPotentialClient(selectedLead.id)}
                          >
                            <Briefcase size={13} />
                            <span>+ Potential Client</span>
                          </button>

                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy === `teardown-${selectedLead.id}`}
                            onClick={() => handleGenerateTeardown(selectedLead.id)}
                          >
                            <FileText size={13} />
                            <span>
                              {busy === `teardown-${selectedLead.id}` ? 'Building...' : '1-Click Teardown'}
                            </span>
                          </button>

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
            TAB 2.5: PIPELINE CRM, HOT REPLIES, TEARDOWNS & PROPOSALS
           ============================================================ */}
        {tab === 'crm' && (() => {
          const crmLeads = leads.filter((l) => {
            const st = l.pipeline_stage || 'cold';
            if (crmFilter === 'active') return Boolean(l.replied_at) || st !== 'cold';
            if (crmFilter === 'replied') return Boolean(l.replied_at) || st === 'replied';
            if (crmFilter === 'all') return true;
            return st === crmFilter;
          });
          const activeLead =
            crmLeads.find((l) => l.id === selectedId) || crmLeads[0] || selectedLead || null;
          const totalInr = leads
            .filter((l) => (l.deal_currency || 'INR') === 'INR' && l.pipeline_stage !== 'lost')
            .reduce((sum, l) => sum + (Number(l.deal_value) || 0), 0);
          const totalUsd = leads
            .filter((l) => l.deal_currency === 'USD' && l.pipeline_stage !== 'lost')
            .reduce((sum, l) => sum + (Number(l.deal_value) || 0), 0);

          return (
            <>
              <div className="page-head">
                <div>
                  <h1 className="page-title">Potential Clients</h1>
                  <p className="page-sub">
                    Automatically adds every client that replies on WhatsApp (and anyone you mark as potential) — reply, build teardowns, book calls, and generate proposals.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleSendDigestNow}
                    disabled={busy === 'digest'}
                  >
                    <Bell size={13} />
                    <span>{busy === 'digest' ? 'Sending...' : 'Send 9 PM Digest Now'}</span>
                  </button>
                </div>
              </div>

              <div className="chip-row" style={{ marginBottom: 16 }}>
                <span className="badge">
                  Hot/Warm Replies: {leads.filter((l) => l.replied_at).length}
                </span>
                <span className="badge">
                  Calls Booked: {leads.filter((l) => l.pipeline_stage === 'call_booked').length}
                </span>
                <span className="badge">
                  Proposals: {leads.filter((l) => l.pipeline_stage === 'proposal_sent').length}
                </span>
                <span className="badge">
                  Won: {leads.filter((l) => l.pipeline_stage === 'won').length}
                </span>
                <span className="badge">Pipeline INR: ₹{totalInr.toLocaleString('en-IN')}</span>
                <span className="badge">Pipeline USD: ${totalUsd.toLocaleString('en-US')}</span>
              </div>

              <div className="chip-row" style={{ marginBottom: 18 }}>
                {[
                  ['active', 'Active Deals & Replies'],
                  ['replied', 'Replied'],
                  ['call_booked', 'Call Booked'],
                  ['proposal_sent', 'Proposal Sent'],
                  ['won', 'Won'],
                  ['all', 'All Leads'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`chip ${crmFilter === key ? 'active' : ''}`}
                    onClick={() => setCrmFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="queue-layout">
                <div className="lead-list">
                  {crmLeads.length === 0 ? (
                    <div style={{ padding: 20, color: 'var(--muted)', fontSize: '0.84rem' }}>
                      No leads in this stage yet. Switch filter to <strong>All Leads</strong> to move any lead into your pipeline or generate a 1-click Teardown / Proposal.
                    </div>
                  ) : (
                    crmLeads.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        className={`lead-item ${activeLead?.id === l.id ? 'active' : ''}`}
                        onClick={() => setSelectedId(l.id)}
                      >
                        <div className="lead-item-top">
                          <span className="lead-name">{l.name}</span>
                          <span
                            className={`pill ${
                              l.reply_intent === 'hot' || l.pipeline_stage === 'won'
                                ? 'sent'
                                : l.pipeline_stage === 'call_booked' || l.pipeline_stage === 'proposal_sent'
                                  ? 'drafted'
                                  : ''
                            }`}
                          >
                            {l.reply_intent ? l.reply_intent : l.pipeline_stage || 'cold'}
                          </span>
                        </div>
                        <div className="lead-meta">
                          {l.domain}
                          {l.deal_value ? ` · ${l.deal_currency === 'USD' ? '$' : '₹'}${l.deal_value}` : ''}
                        </div>
                      </button>
                    ))
                  )}
                </div>

                {activeLead ? (
                  <div style={{ display: 'grid', gap: 16 }}>
                    {/* Incoming WhatsApp Reply & AI Assistant */}
                    <div className="card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                        <div>
                          <h2 className="card-title" style={{ margin: 0 }}>
                            {activeLead.name} {activeLead.founder_name ? `(${activeLead.founder_name})` : ''}
                          </h2>
                          <div style={{ fontFamily: 'var(--mono)', fontSize: '0.75rem', color: 'var(--muted)', marginTop: 3 }}>
                            {activeLead.domain} · {activeLead.primary_phone ? `+${activeLead.primary_phone}` : 'No WA'} · {activeLead.primary_email || 'No email'}
                          </div>
                        </div>
                        {activeLead.reply_intent && (
                          <span className={`pill ${activeLead.reply_intent === 'hot' ? 'sent' : 'drafted'}`}>
                            INTENT: {activeLead.reply_intent}
                          </span>
                        )}
                      </div>

                      {activeLead.last_reply_text && (
                        <div
                          style={{
                            padding: 12,
                            borderRadius: 6,
                            border: '1px solid rgba(52, 211, 153, 0.35)',
                            background: 'rgba(52, 211, 153, 0.06)',
                            marginBottom: 14,
                            fontSize: '0.86rem',
                          }}
                        >
                          <div style={{ fontFamily: 'var(--mono)', fontSize: '0.68rem', color: 'var(--ok)', marginBottom: 4 }}>
                            THEIR WHATSAPP REPLY
                          </div>
                          <div>"{activeLead.last_reply_text}"</div>
                        </div>
                      )}

                      <div className="field">
                        <label>Quick Reply / AI Suggested WhatsApp Response</label>
                        <textarea
                          className="textarea"
                          rows={3}
                          value={crmSuggestedReply}
                          onChange={(e) => setCrmSuggestedReply(e.target.value)}
                          placeholder="AI drafts a response with your Cal.com link automatically when they reply, or type one here..."
                        />
                      </div>

                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={handleSendCrmReply}
                          disabled={busy === 'crm-reply' || !activeLead.primary_phone || !crmSuggestedReply}
                        >
                          <MessageCircle size={13} />
                          <span>{busy === 'crm-reply' ? 'Sending...' : 'Send WhatsApp Reply'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleGenerateTeardown(activeLead.id)}
                          disabled={busy === `teardown-${activeLead.id}`}
                        >
                          <FileText size={13} />
                          <span>
                            {busy === `teardown-${activeLead.id}`
                              ? 'Building Teardown...'
                              : activeLead.teardown_json
                                ? 'Regenerate Teardown PDF'
                                : '1-Click Brand Teardown'}
                          </span>
                        </button>
                        {activeLead.teardown_json && (
                          <a
                            className="btn btn-sm"
                            href={`${getStoredApiBase()}/teardown/${activeLead.id}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalLink size={13} /> Open Teardown
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Deal Stage, Call Reminder & 1-Click Proposal */}
                    <div className="card">
                      <h2 className="card-title">Deal Pipeline, Call Reminder &amp; Proposal</h2>
                      <p className="card-desc">
                        Set a call time (or connect Cal.com webhook) to automatically send a 1-hour WhatsApp reminder, then turn call notes into a Kiks Studios Proposal PDF.
                      </p>

                      <div className="grid-2" style={{ gap: 12 }}>
                        <div className="field">
                          <label>Pipeline Stage</label>
                          <select
                            className="select"
                            value={crmStage}
                            onChange={(e) => setCrmStage(e.target.value)}
                          >
                            <option value="cold">Cold</option>
                            <option value="replied">Replied</option>
                            <option value="call_booked">Call Booked</option>
                            <option value="proposal_sent">Proposal Sent</option>
                            <option value="won">Won</option>
                            <option value="lost">Lost</option>
                          </select>
                        </div>

                        <div className="field">
                          <label>Scheduled Call (ISO / Local DateTime for 1-Hr WA Reminder)</label>
                          <input
                            className="input"
                            type="datetime-local"
                            value={crmCallAt ? crmCallAt.slice(0, 16) : ''}
                            onChange={(e) => setCrmCallAt(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="grid-2" style={{ gap: 12 }}>
                        <div className="field">
                          <label>Deal Value</label>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            value={crmDealValue}
                            onChange={(e) => setCrmDealValue(e.target.value)}
                            placeholder="80000"
                          />
                        </div>
                        <div className="field">
                          <label>Currency</label>
                          <select
                            className="select"
                            value={crmCurrency}
                            onChange={(e) => setCrmCurrency(e.target.value)}
                          >
                            <option value="INR">INR (₹)</option>
                            <option value="USD">USD ($)</option>
                          </select>
                        </div>
                      </div>

                      <div className="field">
                        <label>15-Min Call Notes (Used to Auto-Generate Kiks Studios Proposal)</label>
                        <textarea
                          className="textarea"
                          rows={4}
                          value={crmCallNotes}
                          onChange={(e) => setCrmCallNotes(e.target.value)}
                          placeholder="e.g. Wants 2-week brand sprint + custom Next.js storefront + 8 monthly reels. Launch target end of month."
                        />
                      </div>

                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={handleSaveCrm}
                          disabled={busy === 'crm-save'}
                        >
                          <Check size={13} />
                          <span>{busy === 'crm-save' ? 'Saving...' : 'Save Deal Info'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleGenerateProposal(activeLead.id)}
                          disabled={busy === `proposal-${activeLead.id}`}
                        >
                          <Sparkles size={13} />
                          <span>
                            {busy === `proposal-${activeLead.id}`
                              ? 'Generating Proposal...'
                              : 'Generate Kiks Proposal PDF'}
                          </span>
                        </button>
                        {activeLead.proposal_json && (
                          <a
                            className="btn btn-sm"
                            href={`${getStoredApiBase()}/proposal/${activeLead.id}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalLink size={13} /> Open Proposal
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="card" style={{ color: 'var(--muted)' }}>
                    Select a lead on the left to manage replies, calls, teardowns, and proposals.
                  </div>
                )}
              </div>
            </>
          );
        })()}

        {/* ============================================================
            TAB 3: SENT LOG
           ============================================================ */}
        {tab === 'logs' && (
          <>
            <div className="page-head">
              <div>
                <h1 className="page-title">Sent Log</h1>
                <p className="page-sub">
                  Audit trail of all outgoing emails &amp; WhatsApp messages (enforces daily rate caps and duplicate protection).
                </p>
              </div>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleClearAllLogs}
                disabled={busy === 'clear-logs' || logs.length === 0}
              >
                <Trash2 size={14} />
                <span>{busy === 'clear-logs' ? 'Clearing...' : 'Clear All Logs'}</span>
              </button>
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
            TAB 4: SETTINGS & STUDIO PROFILE (NEVER BLANK!)
           ============================================================ */}
        {tab === 'settings' && !settings && (
          <div className="card" style={{ textAlign: 'center', padding: 48 }}>
            <h2 className="card-title" style={{ marginBottom: 8 }}>Loading Settings...</h2>
            <p className="card-desc">
              Waiting for the local Kiks Outreach API to respond.
            </p>
            <button type="button" className="btn btn-primary" onClick={loadAll}>
              <RefreshCw size={14} /> Reload Settings
            </button>
          </div>
        )}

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
                <h2 className="card-title">Hot-Lead Alerts, Cal.com, 9 PM Digest &amp; Shared Team Lock</h2>
                <p className="card-desc">
                  Instant WhatsApp alerts on hot replies, automatic 1-hour call reminders, daily 9 PM summary, and multi-teammate deduplication.
                </p>
                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>Alert &amp; Daily Digest WhatsApp Phone</label>
                    <input
                      className="input"
                      value={settings.alert_whatsapp_phone || ''}
                      onChange={(e) =>
                        setSettings({ ...settings, alert_whatsapp_phone: e.target.value })
                      }
                      placeholder="e.g. 918217222301 (blank = self-chat)"
                    />
                  </div>
                  <div className="field">
                    <label>Cal.com 15-Min Booking Link</label>
                    <input
                      className="input"
                      value={settings.cal_booking_url || ''}
                      onChange={(e) =>
                        setSettings({ ...settings, cal_booking_url: e.target.value })
                      }
                      placeholder="https://cal.com/shivansh-life/15min"
                    />
                  </div>
                </div>

                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>Daily Digest Time (IST, 24h)</label>
                    <input
                      className="input"
                      value={settings.daily_digest_time || '21:00'}
                      onChange={(e) =>
                        setSettings({ ...settings, daily_digest_time: e.target.value })
                      }
                      placeholder="21:00"
                    />
                  </div>
                  <div className="field">
                    <label>Shared Team Lead-Lock Hub URL (Optional)</label>
                    <input
                      className="input"
                      value={settings.team_sync_url || ''}
                      onChange={(e) =>
                        setSettings({ ...settings, team_sync_url: e.target.value })
                      }
                      placeholder="https://your-kiks-hub.up.railway.app"
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 8, marginBottom: 14, fontSize: '0.84rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.auto_reply_hot_leads === 'true'}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          auto_reply_hot_leads: e.target.checked ? 'true' : 'false',
                        })
                      }
                    />
                    <span>
                      Auto-reply to <strong>HOT</strong> WhatsApp replies immediately with my Cal.com booking link
                    </span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.daily_digest_enabled !== 'false'}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          daily_digest_enabled: e.target.checked ? 'true' : 'false',
                        })
                      }
                    />
                    <span>Send daily WhatsApp summary digest at {settings.daily_digest_time || '21:00'} IST</span>
                  </label>
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleSendDigestNow}
                    disabled={busy === 'digest'}
                  >
                    <Bell size={13} />
                    <span>{busy === 'digest' ? 'Sending...' : 'Send Digest Now'}</span>
                  </button>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: '0.72rem', color: 'var(--dim)' }}>
                    Cal.com Webhook URL: /api/webhooks/calcom
                  </span>
                </div>
              </div>

              <div className="card">
                <h2 className="card-title">Mobile App &amp; Cloud Server Connection</h2>
                <p className="card-desc">
                  For the Android App / PWA: point to your 24/7 cloud server URL (Railway, Render, or VPS) or leave blank when running locally.
                </p>
                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>Backend Server URL</label>
                    <input
                      className="input"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      placeholder="Blank = same server, or https://your-app.up.railway.app"
                    />
                  </div>
                  <div className="field">
                    <label>Team Access PIN (Optional)</label>
                    <input
                      className="input"
                      type="password"
                      value={accessPin}
                      onChange={(e) => setAccessPin(e.target.value)}
                      placeholder="Matches server ACCESS_PIN"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={handleSaveConnection}
                  disabled={busy === 'connect'}
                >
                  {busy === 'connect' ? 'Testing Connection...' : 'Save & Test Server Connection'}
                </button>
              </div>

              <div className="card">
                <h2 className="card-title">Kiks Studios Pitch Profile</h2>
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

        {/* ============================================================
            TAB 5: ADMIN — TEAM USERS & ACTIVITY MONITOR
           ============================================================ */}
        {tab === 'admin' && currentUser?.role === 'admin' && (
          <>
            <div className="page-head">
              <div>
                <h1 className="page-title">Admin — Team &amp; Activity Monitor</h1>
                <p className="page-sub">
                  Manage multi-user team accounts and inspect live activity across every logged-in Kiks Studios member.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => loadAdmin(adminFilterUser)}
                >
                  <RefreshCw size={13} /> Refresh
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={handleAdminClearActivity}
                >
                  <Trash2 size={13} /> Clear Activity Log
                </button>
              </div>
            </div>

            <div className="chip-row" style={{ marginBottom: 18 }}>
              <span className="badge">Total Users: {adminData.summary?.totalUsers || 0}</span>
              <span className="badge">Active Today: {adminData.summary?.activeToday || 0}</span>
              <span className="badge">Actions Today: {adminData.summary?.totalActionsToday || 0}</span>
              <span className="badge">Total Logged Actions: {adminData.summary?.totalActionsAll || 0}</span>
            </div>

            <div className="grid-2" style={{ marginBottom: 20 }}>
              {/* Create New Team Member Account */}
              <form className="card" onSubmit={handleAdminCreateUser}>
                <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <UserPlus size={15} /> Add Team Member
                </h2>
                <p className="card-desc">
                  Create login credentials for your Kiks Studios teammates so all their actions are tracked cleanly.
                </p>
                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>Username</label>
                    <input
                      className="input"
                      value={newUserForm.username}
                      onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
                      placeholder="bhumith"
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Full Name</label>
                    <input
                      className="input"
                      value={newUserForm.name}
                      onChange={(e) => setNewUserForm({ ...newUserForm, name: e.target.value })}
                      placeholder="D Bhumith"
                      required
                    />
                  </div>
                </div>
                <div className="grid-2" style={{ gap: 12 }}>
                  <div className="field">
                    <label>Email</label>
                    <input
                      className="input"
                      type="email"
                      value={newUserForm.email}
                      onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                      placeholder="bhumith@kiksstudios.com"
                    />
                  </div>
                  <div className="field">
                    <label>Password</label>
                    <input
                      className="input"
                      type="password"
                      value={newUserForm.password}
                      onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                      placeholder="Min 4 chars"
                      required
                    />
                  </div>
                </div>
                <div className="field">
                  <label>Role</label>
                  <select
                    className="select"
                    value={newUserForm.role}
                    onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value })}
                  >
                    <option value="member">Team Member</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy === 'admin-create'}
                >
                  <UserPlus size={14} /> Create User Account
                </button>
              </form>

              {/* Team Members Table */}
              <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{ padding: '18px 20px 10px' }}>
                  <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Users size={15} /> Logged-In &amp; Registered Users
                  </h2>
                </div>
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>Role</th>
                        <th>Last Login</th>
                        <th>Activity</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(adminData.users || []).map((u) => (
                        <tr key={u.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{u.name}</div>
                            <div style={{ fontFamily: 'var(--mono)', fontSize: '0.72rem', color: 'var(--muted)' }}>
                              @{u.username} {u.email ? `· ${u.email}` : ''}
                            </div>
                          </td>
                          <td>
                            <span className={`pill ${u.role === 'admin' ? 'sent' : ''}`}>
                              {u.role}
                            </span>
                            {!u.active && (
                              <span className="pill" style={{ marginLeft: 4, color: 'var(--err)' }}>
                                disabled
                              </span>
                            )}
                          </td>
                          <td style={{ fontFamily: 'var(--mono)', fontSize: '0.72rem', color: 'var(--dim)' }}>
                            {u.last_login_at || 'Never'}
                          </td>
                          <td style={{ fontFamily: 'var(--mono)', fontSize: '0.72rem' }}>
                            {u.actions_today} today · {u.total_actions} total
                            <div style={{ color: 'var(--muted)' }}>
                              WA: {u.wa_actions} · Mail: {u.email_actions}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setAdminFilterUser(u.username)}
                              >
                                View Logs
                              </button>
                              {u.id !== currentUser.id && (
                                <>
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${u.role === 'admin' ? '' : 'btn-primary'}`}
                                    disabled={busy === `admin-user-${u.id}`}
                                    onClick={() =>
                                      handleAdminUpdateUser(u.id, {
                                        role: u.role === 'admin' ? 'member' : 'admin',
                                      })
                                    }
                                  >
                                    <Shield size={12} />
                                    <span>{u.role === 'admin' ? 'Remove Admin' : 'Make Admin'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={busy === `admin-user-${u.id}`}
                                    onClick={() =>
                                      handleAdminUpdateUser(u.id, { active: !u.active })
                                    }
                                  >
                                    {u.active ? 'Disable' : 'Enable'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-danger"
                                    onClick={() => handleAdminDeleteUser(u.id, u.username)}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Live Activity Audit Feed */}
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '16px 20px',
                  borderBottom: '1px solid var(--line)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div>
                  <h2 className="card-title" style={{ margin: 0 }}>All User Activities</h2>
                  <p className="card-desc" style={{ margin: '4px 0 0' }}>
                    Every login, lead search, WhatsApp/email send, Autopilot toggle, and settings change.
                  </p>
                </div>
                <select
                  className="select"
                  style={{ width: 200 }}
                  value={adminFilterUser}
                  onChange={(e) => setAdminFilterUser(e.target.value)}
                >
                  <option value="all">All Users</option>
                  {(adminData.users || []).map((u) => (
                    <option key={u.id} value={u.username}>
                      @{u.username} ({u.name})
                    </option>
                  ))}
                </select>
              </div>
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Time (UTC)</th>
                      <th>User</th>
                      <th>Action</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(adminData.activities || []).length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ color: 'var(--muted)', padding: 28 }}>
                          No user activity recorded yet.
                        </td>
                      </tr>
                    ) : (
                      adminData.activities.map((a) => (
                        <tr key={a.id}>
                          <td style={{ fontFamily: 'var(--mono)', fontSize: '0.73rem', color: 'var(--dim)' }}>
                            {a.created_at}
                          </td>
                          <td style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem', fontWeight: 600 }}>
                            @{a.username}
                          </td>
                          <td>
                            <span
                              className={`pill ${
                                a.action.includes('SEND') || a.action === 'LOGIN'
                                  ? 'sent'
                                  : a.action.includes('CLEAR') || a.action.includes('DELETE')
                                    ? 'drafted'
                                    : ''
                              }`}
                            >
                              {a.action}
                            </span>
                          </td>
                          <td style={{ color: 'var(--muted)' }}>{a.details}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Mobile Native Bottom Navigation Bar */}
      <nav className="mobile-bottom-nav" aria-label="Primary navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'home' ? 'active' : ''}`}
          onClick={() => setTab('home')}
        >
          <HomeIcon size={18} />
          <span>Home</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'autopilot' ? 'active' : ''}`}
          onClick={() => setTab('autopilot')}
        >
          {autopilot.running && <span className="mobile-nav-dot" />}
          <Zap size={18} />
          <span>Autopilot</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'queue' ? 'active' : ''}`}
          onClick={() => setTab('queue')}
        >
          <Inbox size={18} />
          <span>Queue</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'crm' ? 'active' : ''}`}
          onClick={() => setTab('crm')}
        >
          <Briefcase size={18} />
          <span>Clients</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          <SettingsIcon size={18} />
          <span>Settings</span>
        </button>
      </nav>
    </div>
  );
}
