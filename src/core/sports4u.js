'use strict';

const { scoreKeywordMatch } = require('./siteScraper');

function isSports4u(url) {
  try { return new URL(url).hostname.toLowerCase() === 'sports4u.st'; } catch { return false; }
}

async function searchSports4u(siteUrl, keywords, fetchImpl = fetch) {
  const query = keywords.find(keyword => keyword.includes(' ')) || keywords[0];
  const response = await fetchImpl(new URL(`/api/search?q=${encodeURIComponent(query)}`, siteUrl).href, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`Sports4U search returned HTTP ${response.status}`);
  const data = await response.json();
  const events = Array.isArray(data?.data?.events) ? data.data.events : [];
  return events.filter(event => /^[a-z0-9-]+$/.test(event.slug || '') && event.status?.state !== 'finished').map(event => {
    const url = new URL(`/play/${event.slug}`, siteUrl).href;
    const { matched, score } = scoreKeywordMatch(event.name || '', url, keywords);
    return {
      url,
      title: event.name || event.slug,
      sourceUrl: siteUrl,
      matchedKeywords: matched,
      score,
      embedUrl: new URL(`/api/embed/event/${event.slug}`, siteUrl).href,
    };
  }).filter(event => event.score > 0);
}

module.exports = { isSports4u, searchSports4uEvents: searchSports4u };
