// Builds make/lead-intake.harness.blueprint.json from the real blueprint.
// Run: node scripts/build-make-harness.mjs (after build-make.mjs)
//
// Why: a live test needs something to call the webhook. When the test machine
// cannot reach hook.<zone>.make.com, this harness runs the same modules inside
// Make with "Run scenario": the webhook trigger becomes a scenario input and
// every "Webhook response" becomes a "Return output" with the same status and
// body. Everything after the trigger (validation, dedupe, AI, guardrails,
// sheet, alert, error handlers) is the exact same JSON.
import { readFileSync, writeFileSync } from 'node:fs';

const src = JSON.parse(readFileSync('make/lead-intake.blueprint.json', 'utf8'));
const bp = structuredClone(src);

const walk = (flow, fn) => {
  for (const m of flow) {
    fn(m);
    for (const r of m.routes || []) walk(r.flow, fn);
  }
};

walk(bp.flow, (m) => {
  if (m.module === 'gateway:CustomWebHook') {
    m.module = 'scenario-service:StartSubscenario';
    m.version = 2;
    m.parameters = {};
    m.mapper = {};
    m.metadata.designer.name = 'Entrada de prueba (en lugar del webhook)';
  }
  if (m.module === 'gateway:WebhookRespond') {
    const { status, body } = m.mapper;
    m.module = 'scenario-service:ReturnData';
    m.version = 2;
    m.parameters = {};
    m.mapper = { status: String(status), body };
    m.metadata.designer.name = m.metadata.designer.name.replace('Responder', 'Devolver');
  }
  if (m.mapper?.variables) {
    for (const v of m.mapper.variables) {
      // The webhook reads the key from a header; the harness gets it as an input.
      v.value = v.value.replace(
        'get(map(1.__IMTHEADERS__; "value"; "name"; "x-goru-key"); 1)',
        '1.x_goru_key',
      );
    }
  }
});

bp.name = 'Goru Lab · Prueba en vivo del intake (harness)';
bp.metadata.instant = false;
bp.interface = {
  input: [
    { name: 'name', type: 'text', required: false },
    { name: 'email', type: 'text', required: false },
    { name: 'message', type: 'text', required: false, multiline: true },
    { name: 'source', type: 'text', required: false },
    { name: 'website', type: 'text', required: false },
    { name: 'x_goru_key', type: 'text', required: false },
  ],
  output: [
    { name: 'status', type: 'text', required: false },
    { name: 'body', type: 'text', required: false },
  ],
};

const text = JSON.stringify(bp);
if (text.includes('__IMTHEADERS__') || text.includes('gateway:')) {
  throw new Error('harness still depends on the webhook');
}
writeFileSync('make/lead-intake.harness.blueprint.json', JSON.stringify(bp, null, 2) + '\n');
console.log('make/lead-intake.harness.blueprint.json written,', text.length, 'bytes');
