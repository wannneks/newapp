import { tg } from './tg.js';

function headers(extra = {}) {
  const dev = new URLSearchParams(location.search).get('dev') || sessionStorage.getItem('dev');
  if (dev) return { 'Content-Type': 'application/json', 'x-dev-user': dev, ...extra };
  return { 'Content-Type': 'application/json', authorization: 'tma ' + tg.initData, ...extra };
}

export async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: headers(opts.headers) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
