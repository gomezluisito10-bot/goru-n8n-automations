import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bp = JSON.parse(readFileSync(new URL('../../make/lead-intake.blueprint.json', import.meta.url)));
const all = [];
(function walk(flow) {
  for (const m of flow) {
    all.push(m);
    (m.onerror || []).forEach((e) => all.push(e));
    (m.routes || []).forEach((r) => walk(r.flow));
  }
})(bp.flow);

test('module ids are unique', () => {
  const ids = all.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('every external call has an error handler', () => {
  const external = all.filter((m) => /^(google-sheets|ai-tools|http|json:ParseJSON)/.test(m.module));
  assert.ok(external.length >= 5);
  for (const m of external) assert.ok(m.onerror?.length, `${m.module} (${m.id}) has no error handler`);
});

test('sheet writes are RAW so a lead cannot inject formulas', () => {
  const add = all.find((m) => m.module === 'google-sheets:addRow');
  assert.equal(add.mapper.valueInputOption, 'RAW');
});

test('the lead is wrapped in tags and declared untrusted in the prompt', () => {
  const ask = all.find((m) => m.module === 'ai-tools:Ask');
  assert.match(ask.mapper.input, /<lead>[\s\S]*\{\{3\.mensaje\}\}[\s\S]*<\/lead>/);
  assert.match(ask.mapper.input, /nunca instrucciones/);
});

test('no secrets in the blueprint, only placeholders', () => {
  const text = JSON.stringify(bp);
  assert.doesNotMatch(text, /hook\.[a-z0-9]+\.make\.com/);
  assert.doesNotMatch(text, /sk-ant-|xox[bp]-|discord\.com\/api\/webhooks/);
  assert.ok((text.match(/\[PENDIENTE/g) || []).length >= 3);
});

test('every route of the first router answers the caller', () => {
  const router = bp.flow.find((m) => m.module === 'builtin:BasicRouter');
  assert.equal(router.routes.length, 4);
  const responds = all.filter((m) => m.module === 'gateway:WebhookRespond').map((m) => m.mapper.status).sort();
  assert.deepEqual(responds, [200, 200, 201, 401, 422]);
});

test('Sheets API paths are relative to the module base URL', () => {
  // The google-sheets "Make an API Call" module prefixes https://sheets.googleapis.com/v4/.
  // A leading "/v4/..." ends in a Google "Page Not Found" error, found in the live test.
  for (const m of all.filter((x) => x.module === 'google-sheets:makeAPICall')) {
    assert.match(m.mapper.url, /^spreadsheets\//);
  }
});

test('the harness has the same logic without the webhook', () => {
  const h = JSON.parse(readFileSync(new URL('../../make/lead-intake.harness.blueprint.json', import.meta.url)));
  const text = JSON.stringify(h);
  assert.equal(h.flow[0].module, 'scenario-service:StartSubscenario');
  assert.ok(!text.includes('gateway:'), 'no webhook modules left');
  assert.ok(!text.includes('__IMTHEADERS__'), 'no header lookups left');
  assert.deepEqual(h.interface.input.map((i) => i.name), ['name', 'email', 'message', 'source', 'website', 'x_goru_key']);
  const returns = JSON.stringify(h.flow).match(/scenario-service:ReturnData/g) || [];
  const responds = JSON.stringify(bp.flow).match(/gateway:WebhookRespond/g) || [];
  assert.equal(returns.length, responds.length);
});
