// Background automation, run on an interval by the Node server (and on each
// request in the browser preview):
//  - expire orders whose payment window closed, releasing held stock
//  - auto-confirm delivery of shipped items after the configured transit time
//  - prune stale cart items
import { expireOrder, deliverItem } from './services/commerce.js';
import { notify } from './services/community.js';

export async function runJobs(deps) {
  const { db, policies } = deps;
  const pol = await policies.all();
  const out = { expired: 0, delivered: 0, pruned: 0 };

  const { rows: due } = await db.query(`SELECT id FROM orders WHERE status = 'pending_payment' AND payment_due_at < now()`);
  for (const o of due) if (await expireOrder(deps, o.id)) out.expired++;

  const { rows: transit } = await db.query(
    `SELECT oi.*, o.buyer_id, o.order_number FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE oi.status = 'shipped' AND oi.shipped_at < now() - ($1 || ' minutes')::interval`, [String(pol.auto_deliver_after_minutes)]);
  for (const i of transit) {
    await deliverItem(db, i, `Delivered (${i.carrier} ${i.tracking_number}).`);
    await notify(db, i.buyer_id, { type: 'delivered', title: `Delivered: ${i.artist_snapshot} – ${i.title_snapshot}`, body: 'Enjoy the record. You can now review the seller.', link: `#/orders/${i.order_id}` });
    out.delivered++;
  }

  const pruned = await db.query(`DELETE FROM cart_items WHERE added_at < now() - ($1 || ' days')::interval RETURNING id`, [String(pol.cart_item_ttl_days)]);
  out.pruned = pruned.rows.length;
  return out;
}
