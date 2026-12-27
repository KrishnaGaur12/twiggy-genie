'use client';

import { FormEvent, useEffect, useState } from 'react';
import { createAuthClient } from 'better-auth/react';
import {
  INDIA_CITIES_BY_STATE,
  INDIA_STATES,
  LIVE_CITIES,
  findStateForCity
} from '../../lib/india-locations';
import { GlassDropdown } from '../glass-dropdown';

const auth = createAuthClient();
type Profile = { city: string; diet: string; allergens: string[]; address_line: string; budget: number | null };
type HistoryOrder = { order_id: string; restaurant_name: string; placed_at: string; total: number; items: { dish_id: string; name: string; quantity: number; unit_price: number }[] };
type FavDish = { dish_id: string; name: string; quantity: number };

const diets = ['veg', 'jain', 'eggetarian', 'nonveg'];
const allergyOptions = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

function initialsFor(name?: string | null, email?: string | null) {
  const source = (name || email || 'TG').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

export default function AccountPage() {
  const session = auth.useSession();
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [mode, setMode] = useState<'signup' | 'login'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [otherAllergens, setOtherAllergens] = useState('');
  const [profile, setProfile] = useState<Profile>({
    city: '', diet: 'veg', allergens: [], address_line: '', budget: null
  });
  const [selectedState, setSelectedState] = useState('');
  const [ready, setReady] = useState(false);
  const [hasProfile, setHasProfile] = useState(false);
  const [issuedToken, setIssuedToken] = useState<{ token: string; expires_at: string } | null>(null);
  const [copied, setCopied] = useState('');
  const [history, setHistory] = useState<{ orders: HistoryOrder[]; most_ordered_dishes: FavDish[] } | null>(null);
  const [googleEnabled, setGoogleEnabled] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem('twiggy-glass-theme');
    if (saved === 'dark' || saved === 'light') setTheme(saved);
    fetch('/api/auth/providers', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data?.google) setGoogleEnabled(true); })
      .catch(() => {});
  }, []);

  const switchTheme = (next: 'dark' | 'light') => {
    setTheme(next);
    window.localStorage.setItem('twiggy-glass-theme', next);
  };

  useEffect(() => {
    if (!session.data?.user) { setReady(false); return; }
    let active = true;
    Promise.all([
      fetch('/api/profile'),
      fetch('/api/orders?history=1').catch(() => null)
    ]).then(async ([profRes, histRes]) => {
      if (!profRes.ok) throw new Error('Could not load your profile.');
      const body = await profRes.json();
      if (!active) return;
      if (body.profile) {
        setHasProfile(true);
        setProfile(body.profile);
        setSelectedState(findStateForCity(body.profile.city));
        setOtherAllergens(body.profile.allergens.filter((item: string) => !allergyOptions.includes(item)).join(', '));
      }
      if (histRes && histRes.ok) setHistory(await histRes.json());
      setReady(true);
    }).catch(() => { if (active) setError('Could not load your profile.'); });
    return () => { active = false; };
  }, [session.data?.user?.id]);

  async function submitAuth(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      const result = mode === 'signup'
        ? await auth.signUp.email({ name, email, password })
        : await auth.signIn.email({ email, password });
      if (result.error) setError(result.error.message || 'Sign-in failed. Please check your details.');
    } catch { setError('Unable to connect. Try again.'); }
  }

  async function continueWithGoogle() {
    setError('');
    try {
      const result = await auth.signIn.social({ provider: 'google', callbackURL: '/account' });
      if (result?.error) setError(result.error.message || 'Google sign-in failed. Please try again.');
    } catch {
      setError('Unable to start Google sign-in. Try again.');
    }
  }

  const availableCities = selectedState ? (INDIA_CITIES_BY_STATE[selectedState] ?? []) : [];
  const isCityLive = Boolean(profile.city && LIVE_CITIES.has(profile.city));

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!selectedState) {
      setError('Please select your state or union territory first.');
      return;
    }
    if (!profile.city) {
      setError('Please select your city.');
      return;
    }
    if (!isCityLive) {
      setError('Live restaurant ordering currently supports Bengaluru, Mumbai, Delhi, Hyderabad, Pune, and Chennai.');
      return;
    }
    try {
      const response = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...profile,
          allergens: [
            ...profile.allergens.filter(item => allergyOptions.includes(item)),
            ...otherAllergens.split(',').map(item => item.trim()).filter(Boolean)
          ]
        })
      });
      if (!response.ok) throw new Error();
      setHasProfile(true);
      setNotice('Preferences saved.');
    } catch { setError('Could not save your preferences. Check your details and try again.'); }
  }

  async function createToken() {
    setError('');
    setCopied('');
    try {
      const response = await fetch('/api/tokens', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) {
        setError(data.code === 'PROFILE_REQUIRED' ? 'Save your preferences first.' : 'Could not generate a token.');
        return;
      }
      setIssuedToken(data);
    } catch {
      setError('Could not generate a token. Try again.');
    }
  }

  async function copyText(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      setError('Clipboard access denied. Copy the snippet manually.');
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://twiggy-genie-web-blush.vercel.app';
  const mcpUrl = origin + '/mcp';
  const tokenPlaceholder = issuedToken?.token ?? '<YOUR_TOKEN>';
  const cursorConfig = JSON.stringify({
    mcpServers: { 'twiggy-genie': { url: mcpUrl, headers: { Authorization: 'Bearer ' + tokenPlaceholder } } }
  }, null, 2);
  const claudeConfig = JSON.stringify({
    mcpServers: {
      'twiggy-genie': {
        command: 'npx',
        args: ['-y', 'mcp-remote', mcpUrl, '--header', 'Authorization:${AUTH_HEADER}'],
        env: { AUTH_HEADER: 'Bearer ' + tokenPlaceholder }
      }
    }
  }, null, 2);

  return <div className={'spatial-stage' + (theme === 'light' ? ' theme-light' : '')}>
    <div className="ambient-layer" aria-hidden="true">
      <div className="orb orb-1" />
      <div className="orb orb-2" />
      <div className="orb orb-3" />
      <div className="orb orb-4" />
    </div>

    <div className="spatial-wrap">
      <header className="floating-topbar glass-surface">
        <div className="topbar-user">
          <a href="/" className="avatar-orb">{initialsFor(session.data?.user?.name, session.data?.user?.email)}</a>
          <div className="welcome-text">
            {session.data?.user ? 'Settings & MCP' : 'Sign in'}
            <span>Twiggy Genie · Account</span>
          </div>
        </div>
        <div className="topbar-controls">
          <div className="mode-switch" role="group" aria-label="Glass appearance">
            <button type="button" className={theme === 'light' ? 'active' : ''} onClick={() => switchTheme('light')}>☀ Light</button>
            <button type="button" className={theme === 'dark' ? 'active' : ''} onClick={() => switchTheme('dark')}>☾ Dark</button>
          </div>
          {session.data?.user && <button onClick={() => auth.signOut()} className="secondary" type="button">Sign out</button>}
          <a href="/" className="primary">Back to Chat</a>
        </div>
      </header>

      <div className="spatial-body">
        <nav className="pill-rail glass-surface" aria-label="Account navigation">
          <a href="/" className="rail-btn" title="Genie Chat">⌂</a>
          <a href="/account" className="rail-btn active" title="Preferences">⚙</a>
          <a href="#mcp" className="rail-btn" title="MCP Tokens">⌘</a>
          <a href="#history" className="rail-btn" title="Order History">◷</a>
        </nav>

        <main className="glass-window glass-surface">
          <section className="hero-row">
            <div className="hero-title">
              <h1>{session.data?.user ? 'Your Preferences' : 'Welcome to Genie'}</h1>
              <p>{session.data?.user ? 'Every diet, allergen, and budget rule follows you across chat and MCP.' : 'Sign in with email or Google to unlock safe ordering.'}</p>
            </div>
          </section>

          <div className="account-stack">
            <section className="glass-tile">
              <div className="tile-head">
                <div>
                  <h2>{session.data?.user ? 'Safety Profile' : (mode === 'login' ? 'Sign In' : 'Create Account')}</h2>
                  <p className="tile-sub">{session.data?.user ? 'Verified server-side on every dish' : 'Protected by Better Auth'}</p>
                </div>
                <span className="badge-pill live">{session.data?.user ? 'Active' : 'Auth'}</span>
              </div>
              {error && <p role="alert" className="error">{error}</p>}
              {notice && <p role="status" className="status-chip" style={{ marginBottom: 14 }}><span className="status-dot" />{notice}</p>}
              {session.isPending ? <p className="empty">Loading account…</p> : !session.data?.user ? <>
                {googleEnabled && <>
                  <button type="button" className="google-btn" onClick={() => void continueWithGoogle()}>
                    Continue with Google
                  </button>
                  <div className="divider"><span>or</span></div>
                </>}
                <form onSubmit={submitAuth}>
                  {mode === 'signup' && <label className="field">Name<input value={name} onChange={e => setName(e.target.value)} required autoComplete="name" /></label>}
                  <label className="field">Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" /></label>
                  <label className="field">Password<input type="password" minLength={8} value={password} onChange={e => setPassword(e.target.value)} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
                  <div className="btn-row">
                    <button className="primary">{mode === 'login' ? 'Sign In' : 'Create Account'}</button>
                    <button type="button" className="secondary" onClick={() => { setError(''); setMode(mode === 'login' ? 'signup' : 'login'); }}>
                      {mode === 'login' ? 'Create an account' : 'Already have an account?'}
                    </button>
                  </div>
                </form>
              </> : ready ? <form onSubmit={saveProfile}>
                <GlassDropdown
                  label="State / Union Territory"
                  value={selectedState}
                  placeholder="Select state / union territory"
                  searchable
                  searchPlaceholder="Search state or UT…"
                  options={INDIA_STATES.map(state => ({ value: state, label: state }))}
                  onChange={nextState => {
                    setSelectedState(nextState);
                    setProfile({ ...profile, city: '' });
                    setError('');
                    setNotice('');
                  }}
                />
                <GlassDropdown
                  label="City"
                  value={profile.city}
                  placeholder={selectedState ? 'Select city' : 'Select a state first'}
                  disabled={!selectedState}
                  searchable={availableCities.length > 6}
                  searchPlaceholder="Search city…"
                  options={availableCities.map(c => ({
                    value: c,
                    label: c,
                    badge: LIVE_CITIES.has(c) ? 'Live delivery' : undefined
                  }))}
                  onChange={nextCity => {
                    setProfile({ ...profile, city: nextCity });
                    setError('');
                    setNotice('');
                  }}
                />
                {selectedState && profile.city && !isCityLive && (
                  <p className="warning" style={{ marginTop: -8, marginBottom: 14 }}>
                    We&apos;re expanding to {profile.city} soon. Live ordering is currently available in Bengaluru, Mumbai, Delhi, Hyderabad, Pune, and Chennai.
                  </p>
                )}
                <label className="field">Delivery address<input value={profile.address_line} onChange={e => setProfile({ ...profile, address_line: e.target.value })} required minLength={3} autoComplete="street-address" /></label>
                <GlassDropdown
                  label="Diet"
                  value={profile.diet}
                  placeholder="Select diet"
                  options={diets.map(d => ({
                    value: d,
                    label: d === 'nonveg' ? 'Non-vegetarian' : d === 'veg' ? 'Vegetarian' : d === 'jain' ? 'Jain' : 'Eggetarian'
                  }))}
                  onChange={nextDiet => setProfile({ ...profile, diet: nextDiet })}
                />
                <fieldset style={{ border: 0, padding: 0, margin: '0 0 16px' }}>
                  <legend className="field" style={{ marginBottom: 8 }}>Allergens to avoid</legend>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {allergyOptions.map(item => {
                      const checked = profile.allergens.includes(item);
                      return <label key={item} className={'allergy-pill' + (checked ? ' checked' : '')}>
                        <input type="checkbox" checked={checked} onChange={e => setProfile({ ...profile, allergens: e.target.checked ? [...profile.allergens, item] : profile.allergens.filter(a => a !== item) })} />
                        {item.replace('_', ' ')}
                      </label>;
                    })}
                  </div>
                </fieldset>
                <label className="field">Other allergens (comma-separated)<input value={otherAllergens} onChange={e => setOtherAllergens(e.target.value)} placeholder="e.g. sesame, fish" /></label>
                <label className="field">Default budget in ₹ (optional soft limit)<input type="number" min={0} value={profile.budget ?? ''} onChange={e => setProfile({ ...profile, budget: e.target.value === '' ? null : Number(e.target.value) })} /></label>
                <button className="primary" disabled={!selectedState || !profile.city || !isCityLive}>Save Preferences</button>
              </form> : <p className="empty">Loading your preferences…</p>}
            </section>

            {session.data?.user && hasProfile && <>
              <section className="glass-tile" id="mcp">
                <div className="tile-head">
                  <div>
                    <h2>Connect an MCP Client</h2>
                    <p className="tile-sub">7-day personal bearer token · SHA-256 hashed</p>
                  </div>
                  <span className="badge-pill">Streamable HTTP</span>
                </div>
                <button className="primary" type="button" onClick={() => void createToken()}>Generate MCP Token</button>
                {issuedToken && <div className="token-box">
                  <strong>Your new token — copy now (shown once)</strong>
                  <code>{issuedToken.token}</code>
                  <p className="sub" style={{ color: 'rgba(24,23,21,0.62)' }}>Expires {new Date(issuedToken.expires_at).toLocaleString()}</p>
                  <button className="secondary" type="button" style={{ color: '#181715', borderColor: 'rgba(24,23,21,0.2)', background: 'rgba(24,23,21,0.08)' }} onClick={() => void copyText('token', issuedToken.token)}>{copied === 'token' ? 'Copied' : 'Copy Token'}</button>
                </div>}
                <h3 style={{ fontSize: 13, marginTop: 18 }}>Cursor (.cursor/mcp.json)</h3>
                <pre className="code-block">{cursorConfig}</pre>
                <button className="secondary" type="button" onClick={() => void copyText('cursor', cursorConfig)}>{copied === 'cursor' ? 'Copied' : 'Copy Cursor Config'}</button>
                <h3 style={{ fontSize: 13, marginTop: 18 }}>Claude Desktop (via mcp-remote)</h3>
                <pre className="code-block">{claudeConfig}</pre>
                <button className="secondary" type="button" onClick={() => void copyText('claude', claudeConfig)}>{copied === 'claude' ? 'Copied' : 'Copy Claude Config'}</button>
              </section>

              <section className="glass-tile" id="history">
                <div className="tile-head">
                  <div>
                    <h2>Order History</h2>
                    <p className="tile-sub">Past non-cancelled orders and favourites</p>
                  </div>
                  <span className="badge-pill">{history?.orders?.length ?? 0} orders</span>
                </div>
                {!history?.orders?.length ? <p className="empty">No completed orders yet.</p> : <>
                  {history.most_ordered_dishes.length > 0 && <div className="pill-row">
                    {history.most_ordered_dishes.map(d => <span key={d.dish_id} className="fav-pill">{d.name} ({d.quantity}×)</span>)}
                  </div>}
                  {history.orders.map(o => <div className="order-card" key={o.order_id}>
                    <div className="line" style={{ borderBottom: 0, padding: 0 }}>
                      <strong>{o.restaurant_name}</strong>
                      <strong>₹{o.total}</strong>
                    </div>
                    <p className="sub">{new Date(o.placed_at).toLocaleString()} · {o.items.map(i => `${i.quantity}× ${i.name}`).join(', ')}</p>
                  </div>)}
                </>}
              </section>
            </>}
          </div>
        </main>
      </div>

      <nav className="floating-dock glass-surface" aria-label="Workspace dock">
        <a href="/" className="dock-pill">Chat</a>
        <a href="/account" className="dock-pill active">Preferences</a>
        <a href="#mcp" className="dock-pill">MCP</a>
        <a href="#history" className="dock-pill">History</a>
      </nav>
    </div>
  </div>;
}
