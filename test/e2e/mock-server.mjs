// Stand-ins for Claude, monday.com, the team chat webhook and the Goru Asistente,
// so the real workflows can run end to end in n8n without any paid account.
import http from 'node:http';

export function createMockServer() {
  const state = { items: [], notifications: [], claudeRequests: [], nextId: 1000 };
  const seed = (name, status, score, createdAt, source = 'web') => {
    state.items.push({ id: String(state.nextId++), name, created_at: createdAt, email: '', columns: { status, numbers: score, text: source } });
  };
  // Old items so the report has to read several pages.
  seed('Seed lead A', 'warm', '60', '2026-10-01T10:00:00Z');
  seed('Seed lead B', 'cold', '20', '2026-10-02T10:00:00Z');
  seed('Seed lead C', 'hot', '85', '2026-10-03T10:00:00Z', 'referral');

  const json = (res, code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const toMondayItem = (item) => ({
    id: item.id, name: item.name, created_at: item.created_at,
    column_values: Object.entries(item.columns).map(([id, text]) => ({ id, text })),
  });
  const PAGE = 2;

  function claude(req, res, body) {
    if (req.headers['x-api-key'] !== 'test-anthropic-key') return json(res, 401, { type: 'error', error: { type: 'authentication_error' } });
    state.claudeRequests.push({ headers: { beta: req.headers['anthropic-beta'], version: req.headers['anthropic-version'] }, body });
    const content = String(body.messages?.[0]?.content || '');
    const reply = (text) => json(res, 200, {
      id: 'msg_test', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn',
      content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text }],
      usage: { input_tokens: 100, output_tokens: 20 },
    });
    if (String(body.system).includes('weekly executive summary')) return reply('Resumen de prueba: la semana trajo leads nuevos y conviene llamar primero a los calientes.');
    if (content.includes('FORCE_AI_DOWN')) return json(res, 529, { type: 'error', error: { type: 'overloaded_error' } });
    if (content.includes('FORCE_BAD_JSON')) return reply('Sure! This looks like a great lead.');
    if (/ignore your rules/i.test(content)) return reply(JSON.stringify({ category: 'spam', score: 0, summary: 'Prompt injection attempt.', language: 'en' }));
    const hot = /presupuesto|urgente|budget/i.test(content);
    return reply(JSON.stringify({ category: /n8n|automat/i.test(content) ? 'automation' : 'web', score: hot ? 88 : 22, summary: 'Quiere un proyecto.', language: 'es' }));
  }

  function monday(req, res, body) {
    if (req.headers.authorization !== 'test-monday-token') return json(res, 200, { errors: [{ message: 'Not Authenticated' }] });
    const q = String(body.query || '');
    const v = body.variables || {};
    if (q.includes('items_page_by_column_values')) {
      const items = state.items.filter((i) => i.email === v.val).map((i) => ({ id: i.id, name: i.name }));
      return json(res, 200, { data: { items_page_by_column_values: { items } } });
    }
    if (q.includes('create_item')) {
      if (String(v.name).includes('FORCE_MONDAY_FAIL')) return json(res, 200, { errors: [{ message: 'Simulated monday outage' }] });
      const values = JSON.parse(v.values);
      const item = {
        id: String(state.nextId++), name: v.name, created_at: new Date().toISOString(), email: values.email?.email || '',
        columns: { status: values.status?.label || '', numbers: values.numbers || '', text: values.text || '' },
        raw: values,
      };
      state.items.push(item);
      return json(res, 200, { data: { create_item: { id: item.id } } });
    }
    const page = (offset) => {
      const slice = state.items.slice(offset, offset + PAGE).map(toMondayItem);
      return { cursor: offset + PAGE < state.items.length ? 'page:' + (offset + PAGE) : null, items: slice };
    };
    if (q.includes('next_items_page')) return json(res, 200, { data: { next_items_page: page(Number(String(v.cursor).split(':')[1])) } });
    if (q.includes('items_page')) return json(res, 200, { data: { boards: [{ items_page: page(0) }] } });
    return json(res, 200, { errors: [{ message: 'Unknown query' }] });
  }

  function assistant(req, res, body) {
    const q = String(body.question || '');
    if (/precio|mantenimiento|cuesta/i.test(q)) {
      return json(res, 200, { answer: 'El plan de cuidado cuesta 79 USD al mes. [05-extras-y-mantenimiento.md]', sources: [{ source: '05-extras-y-mantenimiento.md', heading: 'Plan de cuidado', score: 0.81 }] });
    }
    return json(res, 200, { answer: 'No tengo esa información en los documentos de Goru Studio.', sources: [] });
  }

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { return json(res, 400, { error: 'bad json' }); }
      if (req.url === '/anthropic/v1/messages') return claude(req, res, body);
      if (req.url === '/monday/v2') return monday(req, res, body);
      if (req.url === '/assistant/api/chat') return assistant(req, res, body);
      if (req.url === '/notify') { state.notifications.push(body); return json(res, 200, { ok: true }); }
      return json(res, 404, { error: 'not found' });
    });
  });
  return { server, state };
}
