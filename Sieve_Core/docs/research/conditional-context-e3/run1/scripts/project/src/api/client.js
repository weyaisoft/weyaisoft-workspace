'use strict';
// The payments API client.

async function getJson(url, fetchImpl = globalThis.fetch) {
  console.log('[debug] getJson', url);
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + url);
  return res.json();
}

module.exports = { getJson };
