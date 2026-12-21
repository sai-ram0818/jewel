import { api } from './api.js';

/* The price list (report type -> default amount), fetched once per page load. */
let cache = null;
export async function priceMap() {
  if (cache) return cache;
  try {
    const r = await api('/api/price-list');
    cache = Object.fromEntries(r.items.filter((p) => Number(p.price) > 0).map((p) => [p.report_type, String(Number(p.price))]));
  } catch (e) { cache = {}; }
  return cache;
}
export function resetPriceMap() { cache = null; }
