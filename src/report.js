// Weekly report: read every item from the monday.com board (paginated), compute KPIs, add an AI summary.

export function buildPageRequest(cursor, boardId) {
  const fields = 'cursor items { id name created_at column_values (ids: ["status", "numbers", "text"]) { id text } }';
  if (cursor) {
    return {
      query: 'query ($cursor: String!) { next_items_page (limit: 100, cursor: $cursor) { ' + fields + ' } }',
      variables: { cursor },
    };
  }
  return {
    query: 'query ($board: [ID!]) { boards (ids: $board) { items_page (limit: 100) { ' + fields + ' } } }',
    variables: { board: [String(boardId)] },
  };
}

export function readPage(response) {
  if (!response || typeof response !== 'object') throw new Error('monday.com returned an empty response');
  if (Array.isArray(response.errors) && response.errors.length > 0) {
    throw new Error('monday.com error: ' + (response.errors[0].message || 'unknown'));
  }
  const data = response.data || {};
  const page = data.next_items_page || (Array.isArray(data.boards) && data.boards[0] ? data.boards[0].items_page : null);
  if (!page) throw new Error('monday.com response has no items page');
  return { items: Array.isArray(page.items) ? page.items : [], cursor: page.cursor || null };
}

export function computeKpis(items, now) {
  const nowMs = Date.parse(now || new Date().toISOString());
  const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
  const byStatus = {};
  const bySource = {};
  let scoreSum = 0;
  let scored = 0;
  let newThisWeek = 0;
  for (const item of items) {
    const cols = {};
    for (const col of item.column_values || []) cols[col.id] = col.text;
    const status = cols.status || 'unknown';
    byStatus[status] = (byStatus[status] || 0) + 1;
    const source = cols.text || 'unknown';
    bySource[source] = (bySource[source] || 0) + 1;
    const score = Number.parseFloat(cols.numbers);
    if (Number.isFinite(score)) {
      scoreSum += score;
      scored += 1;
    }
    const created = Date.parse(item.created_at);
    if (Number.isFinite(created) && created >= weekAgo && created <= nowMs) newThisWeek += 1;
  }
  const total = items.length;
  const leads = total - (byStatus.handoff || 0);
  return {
    total,
    newThisWeek,
    byStatus,
    bySource,
    averageScore: scored > 0 ? Math.round((scoreSum / scored) * 10) / 10 : null,
    hotRate: leads > 0 ? Math.round(((byStatus.hot || 0) / leads) * 1000) / 10 : 0,
    supportHandoffs: byStatus.handoff || 0,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

export function buildSummaryRequest(kpis, model, language) {
  const lang = language === 'en' ? 'English' : 'Spanish';
  return {
    model: model || 'claude-opus-5-5',
    max_tokens: 1024,
    system:
      'You write a short weekly executive summary for the owner of a small studio. Use only the numbers given. ' +
      'Write 3 to 5 plain sentences in ' + lang + ': what happened, one insight, one recommended action. No markdown.',
    messages: [{ role: 'user', content: '<kpis>\n' + JSON.stringify(kpis, null, 2) + '\n</kpis>' }],
    output_config: { effort: 'low' },
    fallbacks: 'default',
  };
}

export function formatReport(kpis, summary) {
  const statusLine = Object.entries(kpis.byStatus)
    .sort((a, b) => b[1] - a[1])
    .map(([status, count]) => status + ' ' + count)
    .join(', ');
  const lines = [
    'Items on the board: ' + kpis.total + ' (' + kpis.newThisWeek + ' new this week)',
    'By status: ' + (statusLine || 'none'),
    'Average lead score: ' + (kpis.averageScore === null ? 'n/a' : kpis.averageScore),
    'Hot lead rate: ' + kpis.hotRate + '%',
    'Support hand-offs: ' + kpis.supportHandoffs,
    '',
    summary || 'AI summary unavailable this week; the numbers above are complete.',
  ];
  return { title: 'Weekly lead report', text: lines.join('\n'), severity: 'info', kpis };
}
