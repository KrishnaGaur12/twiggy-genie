'use client';
import { useEffect, useState } from 'react';
type Group = {
    is_owner: boolean;
    member_count: number;
    restaurant: {
        name: string;
    };
    cart: {
        items: {
            dish_id: string;
            name: string;
            quantity: number;
            subtotal: number;
        }[];
        total: number;
    };
    my_items: {
        dish_id: string;
        quantity: number;
    }[];
    dishes: {
        dish_id: string;
        name: string;
        price: number;
        orderable: boolean;
    }[];
    order?: {
        status: string;
        total: number;
    };
    preview?: {
        confirmation_id: string;
        total: number;
        requires_second_confirmation: boolean;
        status?: string;
        address: {
            city: string;
            address_line: string;
        };
    };
};
export default function GroupPage() {
    const [invite, setInvite] = useState('');
    const [group, setGroup] = useState<Group | null>(null);
    const [restaurant, setRestaurant] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);
    const [venues, setVenues] = useState<{
        id: string;
        name: string;
    }[]>([]);
    useEffect(() => {
        setInvite(location.hash.slice(1));
        void fetch('/api/profile').then(r => r.ok ? r.json() : null).then(async (data) => { if (!data?.profile)
            return; const p = data.profile; const res = await fetch('/api/restaurants', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ city: p.city, diet: p.diet, allergens: p.allergens, limit: 50 }) }); if (!res.ok)
            return; const found = await res.json(); const unique = new Map<string, {
            id: string;
            name: string;
        }>(); for (const m of found.matches ?? [])
            unique.set(m.restaurant.id, m.restaurant); setVenues([...unique.values()]); }).catch(() => { });
    }, []);
    async function call(action?: Record<string, unknown>) {
        if (busy)
            return;
        setBusy(true);
        setError('');
        try {
            const res = await fetch('/api/groups', { method: action ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(invite ? { 'x-group-invite': invite } : {}) }, ...(action ? { body: JSON.stringify(action) } : {}) });
            const data = await res.json();
            if (!res.ok)
                throw Error(data.code === 'UNAUTHORIZED' ? 'Sign in on the Account page, then return to this link.' : data.code === 'PROFILE_REQUIRED' ? 'Save your delivery preferences on the Account page first.' : data.code === 'NOT_FOUND' ? 'Join this group before viewing it, or check that the invitation has not expired.' : data.code);
            setGroup(data);
            if (data.invite) {
                setInvite(data.invite);
                location.hash = data.invite;
            }
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Group is unavailable');
        }
        finally {
            setBusy(false);
        }
    }
    useEffect(() => { if (!group?.order)
        return; const timer = setInterval(() => void call(), 5000); return () => clearInterval(timer); }, [group?.order?.status, invite]);
    return <div className="spatial-stage theme-light"><main className="spatial-wrap"><section className="glass-window glass-surface">
  <div className="tile-head"><div><h1>Group order</h1><p>Shared simulated meal · one restaurant · everyone’s diet and allergens enforced</p></div><a href="/">Back to Genie</a></div>
  <p><a href="/account">Account and preferences</a> · Each friend signs in with their own account. Invitations expire after one day. The host’s address is used for delivery; only the host can preview and confirm checkout.</p>
  {error && <p role="alert" className="warning">{error}</p>}
  {!group && <div className="glass-tile">{invite ? <button disabled={busy} onClick={() => void call({ action: 'join' })}>Join this group</button> : <><label>Restaurant <select value={restaurant} onChange={e => setRestaurant(e.target.value)}><option value="">Choose an open restaurant</option>{venues.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label><button disabled={busy || !restaurant.trim()} onClick={() => void call({ action: 'create', restaurant_id: restaurant.trim() })}>Create shared order</button></>}</div>}
  {group && <><section className="glass-tile"><h2>{group.restaurant.name}</h2><p>{group.member_count} participants · Shared food must be safe for every participant. A friend with conflicting restrictions cannot join an existing unsafe draft.</p>
   <button onClick={() => { void navigator.clipboard.writeText(location.origin + '/group#' + invite).then(() => setCopied(true)).catch(() => setError('Copy the invitation from your address bar.')); }}>{copied ? 'Link copied' : 'Copy invitation link'}</button><button disabled={busy} onClick={() => void call()}>Refresh</button>
   {group.cart.items.map(i => <div className="line" key={i.dish_id}><span>{i.quantity} × {i.name}</span><strong>₹{i.subtotal}</strong></div>)}<p>Total ₹{group.cart.total}</p>
   {group.order ? <p role="status">Simulated order: {group.order.status.replaceAll('_', ' ')} · ₹{group.order.total}</p> : <>
   {group.is_owner && <button disabled={busy || !group.cart.items.length} onClick={() => void call({ action: 'preview' })}>Preview group order</button>}
   {group.is_owner && group.preview && <div className="warning"><p>Review ₹{group.preview.total} · {group.preview.address.address_line}, {group.preview.address.city}</p>{group.preview.status === 'second_confirmation_required' && <p>This total needs a second separate confirmation.</p>}<button disabled={busy} onClick={() => void call({ action: 'confirm', confirmation_id: group.preview!.confirmation_id })}>Confirm group order</button></div>}
   </>}
  </section>{!group.order && <section className="glass-tile"><h2>Add your items</h2><p>Controls change only your contribution. Other friends’ items remain.</p>{group.dishes.filter(d => d.orderable).map(d => { const qty = group.my_items.find(i => i.dish_id === d.dish_id)?.quantity ?? 0; return <div className="line" key={d.dish_id}><span>{d.name} · ₹{d.price}</span><span><button disabled={busy || qty === 0} onClick={() => void call({ action: 'set_item', dish_id: d.dish_id, quantity: qty - 1 })}>−</button> {qty} <button disabled={busy || qty >= 50} onClick={() => void call({ action: 'set_item', dish_id: d.dish_id, quantity: qty + 1 })}>+</button></span></div>; })}</section>}</>}
 </section></main></div>;
}
