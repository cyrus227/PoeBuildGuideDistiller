// Trade2 ?q= translator. Zero-build ES module: browser + Node, no imports.
// Input shape: schema/build.schema.json gear[].trade_query.
// Never fabricates stat_id or category: absent values are omitted, and a
// gear item without a verified URL/query falls back to plain text.

export function buildTradePayload(tradeQuery) {
  const query = { status: { option: "online" }, stats: [] };

  const stats = Array.isArray(tradeQuery?.stats) ? tradeQuery.stats : [];
  if (stats.length > 0) {
    query.stats.push({
      type: "and",
      filters: stats.map((s) => {
        const filter = { id: s.stat_id };
        const value = {};
        if (s.min != null) value.min = s.min;
        if (s.max != null) value.max = s.max;
        if (Object.keys(value).length > 0) filter.value = value;
        return filter;
      }),
    });
  }

  const ws = tradeQuery?.weighted_sum;
  if (ws != null && Array.isArray(ws.terms) && ws.terms.length > 0) {
    query.stats.push({
      type: "weight",
      value: { min: ws.min },
      filters: ws.terms.map((t) => ({ id: t.stat_id, value: { weight: t.weight } })),
    });
  }

  const filters = {};
  const typeFilters = {};
  if (tradeQuery?.category != null) typeFilters.category = { option: tradeQuery.category };
  if (tradeQuery?.rarity != null) typeFilters.rarity = { option: tradeQuery.rarity };
  if (Object.keys(typeFilters).length > 0) filters.type_filters = { filters: typeFilters };

  const mp = tradeQuery?.max_price;
  if (mp != null) {
    filters.trade_filters = { filters: { price: { max: mp.value, option: mp.currency } } };
  }
  if (Object.keys(filters).length > 0) query.filters = filters;

  return { query, sort: { price: "asc" } };
}

function buildTradeUrl(tradeQuery, payload) {
  const league = encodeURIComponent(tradeQuery.league);
  const q = encodeURIComponent(JSON.stringify(payload));
  return `https://www.pathofexile.com/trade2/search/poe2/${league}?q=${q}`;
}

export function resolveGearTrade(gearItem) {
  const fallbackText = gearItem?.trade_filters ?? null;
  const url = gearItem?.trade_url;
  if (typeof url === "string" && /^https?:\/\/\S+$/.test(url)) {
    return { mode: "url", url, payload: null, fallbackText };
  }
  const tradeQuery = gearItem?.trade_query;
  if (tradeQuery != null) {
    const payload = buildTradePayload(tradeQuery);
    return { mode: "query", url: buildTradeUrl(tradeQuery, payload), payload, fallbackText };
  }
  return { mode: "text", url: null, payload: null, fallbackText };
}
