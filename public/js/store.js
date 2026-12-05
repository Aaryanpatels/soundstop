// App-wide state: signed-in user, cart count, unread notifications.
import { api, session } from './api.js';

const state = { user: null, cartCount: 0, unread: 0, config: null, ready: false };
const subs = new Set();
const emit = () => subs.forEach((fn) => fn(state));

export const store = {
  state,
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  async init() {
    try { state.config = (await api('/config')); } catch { state.config = {}; }
    if (session.token) {
      try { state.user = (await api('/me')).user; await store.refreshCounts(); } catch { session.set(null); state.user = null; }
    }
    state.ready = true;
    emit();
  },
  signIn({ token, user }) { session.set(token); state.user = user; emit(); store.refreshCounts(); },
  signOut() { session.set(null); state.user = null; state.cartCount = 0; state.unread = 0; emit(); },
  setUser(user) { state.user = user; emit(); },
  setCart(cart) { state.cartCount = cart?.item_count || 0; emit(); },
  async refreshCounts() {
    if (!state.user) return;
    try {
      const [{ cart }, n] = await Promise.all([api('/cart'), api('/notifications')]);
      state.cartCount = cart.item_count; state.unread = n.unread; emit();
    } catch { /* ignore */ }
  },
};
