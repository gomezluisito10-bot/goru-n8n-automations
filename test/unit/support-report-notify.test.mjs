import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateQuestion, needsHuman, buildHandoffItem } from '../../src/support.js';
import { buildPageRequest, readPage, computeKpis, formatReport } from '../../src/report.js';
import { formatNotification, formatErrorAlert } from '../../src/notify.js';

test('validateQuestion', () => {
  assert.equal(validateQuestion({ question: '¿Cuánto cuesta?' }).status, 'valid');
  assert.deepEqual(validateQuestion({ question: 'x' }), { status: 'invalid', errors: ['question'] });
  assert.deepEqual(validateQuestion({ question: 'hola que tal', email: 'bad' }), { status: 'invalid', errors: ['email'] });
  assert.equal(validateQuestion({ question: 'hola', website: 'x' }).status, 'spam');
});

test('needsHuman hands off when the docs do not cover the question', () => {
  assert.deepEqual(needsHuman({ answer: 'Sí', sources: [{ source: 'a.md' }] }), { handoff: false, reason: 'answered' });
  assert.equal(needsHuman({ answer: 'No tengo esa información', sources: [] }).reason, 'not_in_knowledge_base');
  assert.equal(needsHuman({ error: { message: 'down' } }).reason, 'assistant_unavailable');
  assert.equal(needsHuman(null).handoff, true);
});

test('buildHandoffItem leaves out the email column when there is no email', () => {
  const values = JSON.parse(buildHandoffItem({ question: 'q', email: '', name: '' }, 'r', 1).variables.values);
  assert.equal(values.email, undefined);
  assert.deepEqual(values.status, { label: 'handoff' });
});

test('page requests and reading both monday page shapes', () => {
  assert.match(buildPageRequest(null, 5).query, /boards/);
  assert.match(buildPageRequest('abc', 5).query, /next_items_page/);
  assert.deepEqual(readPage({ data: { boards: [{ items_page: { cursor: 'c1', items: [{ id: 1 }] } }] } }), { items: [{ id: 1 }], cursor: 'c1' });
  assert.deepEqual(readPage({ data: { next_items_page: { cursor: null, items: [] } } }), { items: [], cursor: null });
  assert.throws(() => readPage({ errors: [{ message: 'rate limited' }] }), /rate limited/);
});

test('computeKpis', () => {
  const item = (status, score, created, source = 'web') => ({
    created_at: created,
    column_values: [{ id: 'status', text: status }, { id: 'numbers', text: score }, { id: 'text', text: source }],
  });
  const k = computeKpis([
    item('hot', '90', '2026-12-10T00:00:00Z'),
    item('warm', '50', '2026-12-09T00:00:00Z'),
    item('cold', '', '2026-11-01T00:00:00Z'),
    item('handoff', '', '2026-12-11T00:00:00Z', 'support'),
  ], '2026-12-12T00:00:00Z');
  assert.equal(k.total, 4);
  assert.equal(k.newThisWeek, 3);
  assert.equal(k.averageScore, 70);
  assert.equal(k.hotRate, 33.3);
  assert.equal(k.supportHandoffs, 1);
  assert.deepEqual(k.bySource, { web: 3, support: 1 });
  assert.match(formatReport(k, null).text, /AI summary unavailable/);
});

test('notifications', () => {
  assert.equal(formatNotification({ title: 'Hi', text: 'there', severity: 'warning' }).text, '[WARNING] Hi\nthere');
  assert.equal(formatNotification({ severity: 'loud' }).severity, 'info');
  const alert = formatErrorAlert({ workflow: { id: 'w1', name: 'Lead' }, execution: { id: '9', url: 'http://n8n/x', lastNodeExecuted: 'Create monday item', error: { message: 'boom' }, mode: 'webhook' } });
  assert.match(alert.text, /Lead \(w1\)/);
  assert.match(alert.text, /Create monday item/);
  assert.match(alert.text, /boom/);
});
