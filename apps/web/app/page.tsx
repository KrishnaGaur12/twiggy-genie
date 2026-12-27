'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createAuthClient } from 'better-auth/react';

import { appendReply, trackingMessages, speakReply, type ChatMessage } from '../lib/chat-features';

const auth = createAuthClient();
type Item = { dish_id: string; name: string; quantity: number; unit_price: number; subtotal: number };
type Cart = { items: Item[]; total: number; eta_minutes: number | null; warnings: string[]; default_budget: number | null };
type Preview = Cart & { stage: number; address: { city: string; address_line: string }; requires_second_confirmation: boolean };
type OrderEvent = { status: string; at: string };
type Order = { order_id: string; status: string; eta_minutes: number; total?: number; events?: OrderEvent[] };
type Message = ChatMessage;
type StreamEvent = { type: string; data: unknown };
type Trace = { name: string; summary?: string; code?: string };
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const ORDER_STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

function timeOfDaySuggestions() {
  const istHour = new Date(Date.now() + 5.5 * 60 * 60 * 1000).getUTCHours();
  if (istHour >= 6 && istHour < 11) {
    return ['Light breakfast under ₹250', 'Quick bite in 30 min', 'Show me my usual'];
  }
  if (istHour >= 11 && istHour < 16) {
    return ['Light Jain lunch', 'Spicy veg under ₹300', 'Show me my usual'];
  }
  if (istHour >= 16 && istHour < 19) {
    return ['Evening snack under ₹200', 'Spicy in 30 min', 'Show me my usual'];
  }
  if (istHour >= 19 && istHour < 23) {
    return ['Dinner for two under ₹500', 'Spicy veg under ₹300', 'Show me my usual'];
  }
  return ['Late-night bite under ₹300', 'Light food in 30 min', 'Show me my usual'];
}

function initialsFor(name?: string | null, email?: string | null) {
  const source = (name || email || 'TG').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

export default function GeniePage() {
  const session = auth.useSession();
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasProfile, setHasProfile] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [traces, setTraces] = useState<Trace[]>([]);
  const [optionChips, setOptionChips] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakingEnabled, setSpeakingEnabled] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const trackingSeen = useRef(new Set<string>());
  const voiceReplies = useRef(false);
  const [weatherSuggestion, setWeatherSuggestion] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [genieOpen, setGenieOpen] = useState(false);
  const [genieQuery, setGenieQuery] = useState('');
  const [composerPulse, setComposerPulse] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const genieWrapRef = useRef<HTMLDivElement>(null);
  const genieInputRef = useRef<HTMLInputElement>(null);
  const cartRef = useRef<HTMLElement>(null);
  const trackerRef = useRef<HTMLElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const suggestions = useMemo(() => timeOfDaySuggestions(), []);

  useEffect(() => {
    const saved = window.localStorage.getItem('twiggy-glass-theme');
    if (saved === 'dark' || saved === 'light') setTheme(saved);
    const win = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    setVoiceSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    setSpeechSupported('speechSynthesis' in window);
    return () => { recognitionRef.current?.stop(); window.speechSynthesis?.cancel(); };
  }, []);

  const switchTheme = (next: 'dark' | 'light') => {
    setTheme(next);
    window.localStorage.setItem('twiggy-glass-theme', next);
  };

  useEffect(() => {
    if (!genieOpen) return;
    const id = window.setTimeout(() => genieInputRef.current?.focus(), 40);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setGenieOpen(false);
    };
    const onMouseDown = (event: MouseEvent) => {
      if (genieWrapRef.current && !genieWrapRef.current.contains(event.target as Node)) {
        setGenieOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [genieOpen]);

  const focusComposer = () => {
    composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      composerRef.current?.focus();
      setComposerPulse(true);
      window.setTimeout(() => setComposerPulse(false), 1100);
    }, 180);
  };

  const refreshCart = useCallback(async () => {
    try {
      const response = await fetch('/api/cart', { cache: 'no-store' });
      if (response.ok) setCart(await response.json());
    } catch { /* Chat keeps working if the cart panel is temporarily unavailable. */ }
  }, []);

  useEffect(() => {
    setReady(false);
    setHasProfile(false);
    setCart(null);
    setOrder(null);
    setMessages([]);
    setPreview(null);
    setWeatherSuggestion(null);
    setTraces([]);
    setOptionChips([]);
    trackingSeen.current.clear();
    if (!session.data?.user) return;
    let active = true;
    async function load() {
      try {
        const response = await fetch('/api/profile');
        const data = await response.json();
        if (!active) return;
        if (!response.ok) throw new Error();
        setHasProfile(Boolean(data.profile));
        if (data.profile?.city) {
          void fetch('/api/weather?city=' + encodeURIComponent(data.profile.city)).then(r => r.ok ? r.json() : null)
            .then(weather => { if (active && weather?.suggestion) setWeatherSuggestion(weather.suggestion); }).catch(() => {});
        }
        if (data.profile) {
          const [history, latest] = await Promise.all([fetch('/api/chat'), fetch('/api/orders')]);
          if (history.ok) {
            const body = await history.json();
            if (active) { setMessages(body.messages); setPreview(body.pending_preview); }
          }
          if (latest.ok && active) setOrder(await latest.json());
          await refreshCart();
        }
        if (active) setReady(true);
      } catch {
        if (active) { setError('Could not load your account. Please refresh the page.'); setReady(true); }
      }
    }
    void load();
    return () => { active = false; };
  }, [session.data?.user?.id, refreshCart]);

  useEffect(() => {
    if (!order) return;
    const updates = trackingMessages(order, trackingSeen.current);
    if (updates.length) setMessages(current => [...current, ...updates]);
  }, [order]);

  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, traces, preview, optionChips]);

  useEffect(() => {
    if (!order || order.status === 'DELIVERED' || order.status === 'CANCELLED') return;
    if (typeof EventSource === 'undefined') {
      const timer = setInterval(async () => {
        try {
          const response = await fetch('/api/orders?order_id=' + encodeURIComponent(order.order_id));
          if (response.ok) setOrder(await response.json());
        } catch { /* Retry on the next interval. */ }
      }, 4000);
      return () => clearInterval(timer);
    }

    let closed = false;
    let source: EventSource | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (closed) return;
      source = new EventSource('/api/orders/' + encodeURIComponent(order.order_id) + '/events');
      source.addEventListener('order', event => {
        try {
          const next = JSON.parse((event as MessageEvent<string>).data) as Order;
          setOrder(next);
          if (next.status === 'DELIVERED' || next.status === 'CANCELLED') { closed = true; source?.close(); }
        } catch { /* Ignore malformed event payload. */ }
      });
      source.addEventListener('end', () => { closed = true; source?.close(); });
      source.onerror = () => {
        source?.close();
        if (!closed) reconnectTimer = setTimeout(connect, 2500);
      };
    };
    connect();
    return () => { closed = true; source?.close(); if (reconnectTimer) clearTimeout(reconnectTimer); };
  }, [order?.order_id, order?.status]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy || !hasProfile) return;
    setBusy(true);
    setError('');
    setInput('');
    setPreview(null);
    setTraces([]);
    setOptionChips([]);
    const replyId = crypto.randomUUID();
    window.speechSynthesis?.cancel();
    setMessages(current => [...current, { role: 'user', content: message }, { id: replyId, role: 'assistant', content: '' }]);
    let completed = false;
    let gotText = false;
    let replyText = '';
    let failed = false;
    try {
      const response = await fetch('/api/chat', {
        signal: AbortSignal.timeout(65000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message })
      });
      if (!response.ok || !response.body) throw new Error('Chat is unavailable. Please try again.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const handle = (event: StreamEvent) => {
        if (event.type === 'text' && typeof event.data === 'string') {
          gotText = true;
          replyText += event.data;
          setMessages(current => appendReply(current, replyId, event.data as string));
        }
        if (event.type === 'done') completed = true;
        if (event.type === 'preview') setPreview(event.data as Preview);
        if (event.type === 'order') setOrder(event.data as Order);
        if (event.type === 'options') {
          const payload = event.data as { options?: string[] };
          if (Array.isArray(payload.options)) setOptionChips(payload.options);
        }
        if (event.type === 'tool') {
          const trace = event.data as { name: string; summary?: string; result?: { code?: string } };
          setTraces(current => [...current, { name: trace.name, summary: trace.summary, code: trace.result?.code }]);
        }
        if (event.type === 'error') {
          failed = true;
          const detail = event.data as { message?: string };
          setError(detail.message ?? 'Genie could not finish that request.');
        }
      };
      for (;;) {
        const part = await reader.read();
        buffer += decoder.decode(part.value, { stream: !part.done });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) if (line) handle(JSON.parse(line));
        if (part.done) break;
      }
      if (buffer.trim()) handle(JSON.parse(buffer));
      if (!completed && !failed) throw Error('Incomplete chat stream');
    } catch {
      failed = true;
      setError('The connection was interrupted. Check your cart before trying again.');
    } finally {
      if (failed) setPreview(null);
      if (!gotText) setMessages(current => current.filter(item => item.id !== replyId || item.content));
      if (!failed && voiceReplies.current && replyText) speakReply(replyText);
      await refreshCart();
      setBusy(false);
    }
  }

  async function cancelCurrentOrder() {
    if (!order || cancelling) return;
    setCancelling(true);
    setError('');
    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', order_id: order.order_id })
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.code === 'NOT_CANCELLABLE'
          ? 'Preparation has started, so this order can no longer be cancelled.'
          : 'Could not cancel the order. Please check its status.');
        return;
      }
      setOrder(data);
    } catch {
      setError('Could not cancel the order. Please try again.');
    } finally {
      setCancelling(false);
    }
  }

  function toggleVoice() {
    if (listening) { recognitionRef.current?.stop(); setListening(false); return; }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;
    window.speechSynthesis?.cancel();
    const recognition = new Ctor();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = event => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) { setInput(transcript); voiceReplies.current = true; setSpeakingEnabled(true); }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  function submit(event: FormEvent) { event.preventDefault(); void send(input); }
  const canCancel = order && (order.status === 'PLACED' || order.status === 'ACCEPTED');
  const itemCount = cart?.items?.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
  const stageIndex = order ? ORDER_STAGES.indexOf(order.status) : -1;
  const budgetPct = cart?.default_budget && cart.default_budget > 0
    ? Math.min(100, Math.round((cart.total / cart.default_budget) * 100))
    : Math.min(100, Math.round(((cart?.total ?? 0) / 2000) * 100));
  const ringBg = `conic-gradient(${budgetPct > 100 ? '#ff7b7b' : '#ffffff'} ${budgetPct}%, rgba(255,255,255,0.16) ${budgetPct}%)`;
  const userName = session.data?.user?.name || (session.data?.user ? 'Friend' : 'Guest');

  return <div className={'spatial-stage' + (theme === 'light' ? ' theme-light' : '')}>
    <div className="ambient-layer" aria-hidden="true">
      <div className="orb orb-1" />
      <div className="orb orb-2" />
      <div className="orb orb-3" />
      <div className="orb orb-4" />
    </div>

    <div className="spatial-wrap">
      {/* Top Floating Glass Bar */}
      <header className="floating-topbar glass-surface">
        <div className="topbar-user">
          <a href="/account" className="avatar-orb" aria-label="Account">
            {initialsFor(session.data?.user?.name, session.data?.user?.email)}
          </a>
          <div className="welcome-text">
            Welcome, {userName}
            <span>Twiggy Genie</span>
          </div>
        </div>

        <div className="genie-anchor" ref={genieWrapRef}>
          <button
            type="button"
            className={'orb-pill' + (genieOpen ? ' is-open' : '')}
            aria-expanded={genieOpen}
            aria-haspopup="dialog"
            onClick={() => setGenieOpen(open => !open)}
          >
            <span className="genie-orb" aria-hidden="true" />
            <span>{busy ? 'Genie is searching safe menus…' : 'Ask Genie for something delicious…'}</span>
          </button>

          {genieOpen && (
            <div className="genie-popover glass-surface" role="dialog" aria-label="Quick ask Genie">
              {!session.data?.user ? (
                <div className="genie-pop-body">
                  <strong>Sign in to ask Genie</strong>
                  <p>Save your diet, allergens, and address once so Genie verifies every dish safely.</p>
                  <a href="/account" className="primary" onClick={() => setGenieOpen(false)}>Sign in or Continue with Google</a>
                </div>
              ) : !hasProfile ? (
                <div className="genie-pop-body">
                  <strong>Finish setting up your profile</strong>
                  <p>Select your state, city, diet, and allergens to unlock live menu search and ordering.</p>
                  <a href="/account" className="primary" onClick={() => setGenieOpen(false)}>Open Preferences</a>
                </div>
              ) : (
                <div className="genie-pop-body">
                  <form
                    className="genie-pop-form"
                    onSubmit={e => {
                      e.preventDefault();
                      const q = genieQuery.trim();
                      if (!q || busy) return;
                      setGenieQuery('');
                      setGenieOpen(false);
                      focusComposer();
                      void send(q);
                    }}
                  >
                    <input
                      ref={genieInputRef}
                      value={genieQuery}
                      onChange={e => setGenieQuery(e.target.value)}
                      placeholder="Try: spicy veg under ₹300, no peanuts…"
                      maxLength={2000}
                    />
                    <button type="submit" className="primary" disabled={!genieQuery.trim() || busy}>Ask</button>
                  </form>
                  <div className="genie-pop-chips">
                    {(weatherSuggestion ? [weatherSuggestion, ...suggestions.slice(1)] : suggestions).map(s => (
                      <button
                        key={s}
                        type="button"
                        className="filter-pill"
                        disabled={busy}
                        onClick={() => {
                          setGenieOpen(false);
                          focusComposer();
                          void send(s);
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="topbar-controls">
          <div className="mode-switch" role="group" aria-label="Glass appearance">
            <button type="button" className={theme === 'light' ? 'active' : ''} onClick={() => switchTheme('light')}>☀ Light</button>
            <button type="button" className={theme === 'dark' ? 'active' : ''} onClick={() => switchTheme('dark')}>☾ Dark</button>
          </div>
          <a href="/account" className="icon-circle" title="Settings & MCP" aria-label="Settings and MCP">⚙</a>
        </div>
      </header>

      {/* Detached Side Pill Rail + Main Glass Window */}
      <div className="spatial-body">
        <nav className="pill-rail glass-surface" aria-label="Quick navigation">
          <a href="/" className="rail-btn active" title="Genie Chat" aria-label="Genie Chat">⌂</a>
          <button type="button" className="rail-btn" title="Cart" aria-label="Cart" onClick={() => cartRef.current?.scrollIntoView({ behavior: 'smooth' })}>▣</button>
          <button type="button" className="rail-btn" title="Order Tracker" aria-label="Order Tracker" onClick={() => trackerRef.current?.scrollIntoView({ behavior: 'smooth' })}>◎</button>
          <a href="/account#mcp" className="rail-btn" title="MCP Tokens" aria-label="MCP Tokens">⌘</a>
          <a href="/account#history" className="rail-btn" title="Order History" aria-label="Order History">◷</a>
          <a href="/account" className="rail-btn" title="Preferences" aria-label="Preferences">⚙</a>
        </nav>

        <main className="glass-window glass-surface">
          {/* Hero Metrics Row */}
          <section className="hero-row">
            <div className="hero-title">
              <h1>Twiggy Genie</h1>
              <p>Safe AI ordering backed by verified MCP guardrails</p>
            </div>

            <div className="ring-metric" title="Budget usage">
              <div className="ring" style={{ background: ringBg }}>
                <div className="ring-inner">{budgetPct}%</div>
              </div>
              <div className="metrics-group">
                <div className="metric-stat">
                  <span>Cart Total</span>
                  <strong>{cart?.total ?? 0}<sup>₹</sup></strong>
                </div>
                <div className="metric-stat">
                  <span>Est. Delivery</span>
                  <strong>{cart?.eta_minutes ?? order?.eta_minutes ?? '--'}<sup>m</sup></strong>
                </div>
                <div className="metric-stat">
                  <span>Items</span>
                  <strong>{itemCount}</strong>
                </div>
              </div>
            </div>
          </section>

          {/* Quick Pill Row */}
          <div className="pill-row">
            {(weatherSuggestion ? [weatherSuggestion, ...suggestions.slice(1)] : suggestions).map((s, idx) => (
              <button type="button" key={s} className={'filter-pill' + (idx === 0 ? ' active' : '')} disabled={busy || !hasProfile} onClick={() => void send(s)}>
                {s}
              </button>
            ))}
            <button type="button" className="plus-pill" title="New message" aria-label="Focus message composer" disabled={!hasProfile} onClick={() => composerRef.current?.focus()}>+</button>
          </div>

          {/* Bento Glass Grid */}
          <div className="bento-grid">
            <section className="glass-tile chat-tile" aria-label="Genie chat">
              <div className="tile-head">
                <div>
                  <h2>Genie Chat</h2>
                  <p className="tile-sub">English &amp; Hinglish · preview required before order</p>
                </div>
                <span className={'badge-pill' + (busy ? ' live' : '')}>{busy ? 'Thinking…' : 'Host-Gated'}</span>
              </div>

              <div className="messages" aria-live="polite">
                {session.isPending || (session.data?.user && !ready) ? <p className="empty">Loading your account…</p> :
                  !session.data?.user ? <div className="welcome-card">
                    <div className="genie-orb welcome-orb" aria-hidden="true" />
                    <h3>Good food, safely ordered.</h3>
                    <p>Sign in with email or Google to save your diet, allergens, and delivery address once.</p>
                    <a href="/account" className="primary">Sign in or Continue with Google</a>
                  </div> :
                  !hasProfile ? <div className="welcome-card">
                    <div className="genie-orb welcome-orb" aria-hidden="true" />
                    <h3>Set your preferences</h3>
                    <p>Add your city, diet, and allergens so Genie verifies every dish automatically.</p>
                    <a href="/account" className="primary">Open Preferences</a>
                  </div> :
                  messages.length === 0 ? <div className="welcome-card">
                    <div className="genie-orb welcome-orb" aria-hidden="true" />
                    <h3>What are you craving?</h3>
                    <p>Tap a quick pill above or tell Genie what you love and what to avoid.</p>
                  </div> :
                  messages.map((message, index) => <div key={index} className={'message ' + message.role}>
                    {message.content && <div className="bubble">{message.content}</div>}
                  </div>)}

                {busy && !messages.at(-1)?.content && <p className="empty">Checking safe options…</p>}
                {optionChips.length > 0 && !busy && <div className="options-bar">
                  {optionChips.map(opt => <button type="button" className="filter-pill" key={opt} onClick={() => void send(opt)}>{opt}</button>)}
                </div>}
                {traces.length > 0 && <details className="trace">
                  <summary>What Genie checked ({traces.length})</summary>
                  <ul>{traces.map((trace, index) => <li key={index}>{trace.summary || (trace.name.replaceAll('_', ' ') + (trace.code ? ' · ' + trace.code.toLowerCase().replaceAll('_', ' ') : ''))}</li>)}</ul>
                </details>}
                {preview && <div className="preview-card">
                  <h3>{preview.stage === 2 ? 'Second confirmation required' : 'Review your order'}</h3>
                  {preview.items?.map(item => <div className="line" key={item.dish_id}>
                    <span>{item.quantity} × {item.name}</span>
                    <strong>₹{item.subtotal}</strong>
                  </div>)}
                  <div className="total"><span>Total</span><span>₹{preview.total}</span></div>
                  <p className="sub">ETA {preview.eta_minutes}m · {preview.address?.address_line}, {preview.address?.city}</p>
                  {preview.warnings?.map(w => <div className="warning" key={w}>{w.replaceAll('_', ' ')}</div>)}
                  <div className="btn-row">
                    <button className="primary" type="button" disabled={busy} onClick={() => void send('yes')}>Confirm Order</button>
                    <button className="secondary" type="button" disabled={busy} onClick={() => composerRef.current?.focus()}>Change</button>
                  </div>
                </div>}
                {error && <p className="error" role="alert">{error}</p>}
                <div ref={end} />
              </div>

              <div className={'composer' + (composerPulse ? ' composer-pulse' : '')}>
                <form onSubmit={submit}>
                  <span className="genie-orb" aria-hidden="true" style={{ width: 22, height: 22 }} />
                  <input ref={composerRef} value={input} onChange={e => setInput(e.target.value)} placeholder="Ask Genie: spicy veg under ₹300, no peanuts…" aria-label="Your message" disabled={!hasProfile || busy} maxLength={2000} />
                  {voiceSupported && <button type="button" className={'mic-btn' + (listening ? ' listening' : '')} onClick={toggleVoice} disabled={!hasProfile || busy} aria-label={listening ? 'Stop voice input' : 'Start voice input'}>{listening ? 'Stop' : 'Mic'}</button>}
                  {speechSupported && <button type="button" className={'mic-btn voice-toggle ' + (speakingEnabled ? 'voice-on' : 'voice-off')} aria-label={speakingEnabled ? 'Turn spoken replies off' : 'Turn spoken replies on'} aria-pressed={speakingEnabled} onClick={() => { const enabled = !speakingEnabled; voiceReplies.current = enabled; setSpeakingEnabled(enabled); if (!enabled) window.speechSynthesis.cancel(); else { const latest = messages.filter(m => m.role === 'assistant' && m.content).at(-1); if (latest) speakReply(latest.content); } }}>{speakingEnabled ? '● Voice on' : 'Voice off'}</button>}
                  <button className="primary" disabled={!input.trim() || !hasProfile || busy}>Send</button>
                </form>
                <p className="hint">Orders only place after your explicit whole-message confirmation.</p>
              </div>
            </section>

            <div className="side-stack">
              <section className="glass-tile" ref={cartRef}>
                <div className="tile-head">
                  <div>
                    <h2>Your Cart</h2>
                    <p className="tile-sub">Atomic single-restaurant cart · <a href="/group">Group order</a></p>
                  </div>
                  <span className="badge-pill">{itemCount} items</span>
                </div>
                {!cart?.items?.length ? <p className="empty">Empty for now. Ask Genie for a dish to fill your cart.</p> : <>
                  {cart.items.map(item => <div className="line" key={item.dish_id}>
                    <span>{item.quantity} × {item.name}</span>
                    <strong>₹{item.subtotal}</strong>
                  </div>)}
                  <div className="total"><span>Total</span><span>₹{cart.total}</span></div>
                  <p className="sub">ETA {cart.eta_minutes}m{cart.default_budget != null ? ` · Cap ₹${cart.default_budget}` : ''}</p>
                  {cart.warnings?.map(w => <div className="warning" key={w}>{w.replaceAll('_', ' ')}</div>)}
                </>}
              </section>

              <section className={order ? 'glass-tile' : 'glass-tile-light'} ref={trackerRef}>
                <div className="tile-head">
                  <div>
                    <h2>Order Tracker</h2>
                    <p className="tile-sub">Live updates via SSE</p>
                  </div>
                  <span className={'badge-pill' + (order?.status === 'CANCELLED' ? ' warn' : order ? ' live' : '')}>
                    {order ? 'Live' : 'Standby'}
                  </span>
                </div>
                {order ? <>
                  <span className="status-chip"><span className="status-dot" />{order.status.replaceAll('_', ' ')}</span>
                  <p className="sub">ETA {order.eta_minutes}m{order.total ? ` · ₹${order.total}` : ''}</p>
                  <div className="glass-bars" aria-hidden="true">
                    {ORDER_STAGES.map((stage, idx) => {
                      const height = 28 + idx * 16;
                      const cls = order.status === 'CANCELLED'
                        ? 'g-bar cancelled'
                        : idx < stageIndex ? 'g-bar done'
                        : idx === stageIndex ? 'g-bar current'
                        : 'g-bar';
                      return <div key={stage} className={cls} style={{ height: `${height}%` }} title={stage} />;
                    })}
                  </div>
                  {order.events && order.events.length > 0 && <ul className="events-list">
                    {order.events.map(ev => <li key={ev.status}>
                      <strong>{ev.status.replaceAll('_', ' ')}</strong>
                      <span>{new Date(ev.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                    </li>)}
                  </ul>}
                  {canCancel && <button className="danger" type="button" disabled={cancelling} onClick={() => void cancelCurrentOrder()}>
                    {cancelling ? 'Cancelling…' : 'Cancel Order'}
                  </button>}
                </> : <p className="empty" style={{ color: 'rgba(24,23,21,0.62)' }}>Your live delivery progress and timeline will float here after checkout.</p>}
              </section>
            </div>
          </div>
        </main>
      </div>

      {/* Bottom Floating Spatial Dock */}
      <nav className="floating-dock glass-surface" aria-label="Workspace dock">
        <a href="/" className="dock-pill active">Chat</a>
        <button type="button" className="dock-pill" onClick={() => cartRef.current?.scrollIntoView({ behavior: 'smooth' })}>Cart</button>
        <button type="button" className="dock-pill" onClick={() => trackerRef.current?.scrollIntoView({ behavior: 'smooth' })}>Track</button>
        <a href="/account" className="dock-pill">Preferences</a>
        <a href="/account#mcp" className="dock-pill">MCP</a>
        <a href="/account#history" className="dock-pill">History</a>
      </nav>
    </div>
  </div>;
}
