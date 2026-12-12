// Builds the n8n workflow exports in workflows/ from the tested helpers in src/.
// The JSON files are committed so they can be imported straight into n8n; CI checks they are up to date.
import { writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as claude from '../src/claude.js';
import * as lead from '../src/lead.js';
import * as support from '../src/support.js';
import * as report from '../src/report.js';
import * as notify from '../src/notify.js';

const outDir = new URL('../workflows/', import.meta.url);
mkdirSync(outDir, { recursive: true });

export const IDS = {
  errorHandler: 'goruErrorHndlr00',
  leadIntake: 'goruLeadIntake01',
  support: 'goruSupportHnd02',
  weeklyReport: 'goruWeeklyRpt003',
  notify: 'goruNotifySubw10',
};

const CRED = {
  webhook: { httpHeaderAuth: { id: 'goruCredWebhook1', name: 'Goru webhook secret' } },
  claude: { httpHeaderAuth: { id: 'goruCredClaude01', name: 'Anthropic API key' } },
  monday: { httpHeaderAuth: { id: 'goruCredMonday01', name: 'monday.com API token' } },
};

// Stable ids so rebuilding gives byte-identical files.
const uuid = (seed) => {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

function codeNode(wf, name, pos, fns, glue, notes) {
  const header = '// Generated from src/ by scripts/build.mjs. Edit the source there, not here.\n\n';
  const body = fns.map((fn) => fn.toString()).join('\n\n');
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos,
    parameters: { jsCode: header + body + '\n\n' + glue.trim() + '\n' },
    ...(notes ? { notes, notesInFlow: true } : {}),
  };
}

function webhookNode(wf, name, pos, path, responseMode) {
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.webhook', typeVersion: 2, position: pos,
    webhookId: uuid(wf + name + 'hook'),
    parameters: { httpMethod: 'POST', path, authentication: 'headerAuth', responseMode, options: {} },
    credentials: CRED.webhook,
  };
}

function httpNode(wf, name, pos, { url, cred, headers = [], body, timeout = 30000, errorOutput = false, notes }) {
  const params = {
    method: 'POST', url,
    sendHeaders: headers.length > 0,
    ...(headers.length ? { headerParameters: { parameters: headers } } : {}),
    sendBody: true, specifyBody: 'json', jsonBody: body,
    options: { timeout },
  };
  if (cred) Object.assign(params, { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' });
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
    parameters: params,
    ...(cred ? { credentials: cred } : {}),
    retryOnFail: true, maxTries: 3, waitBetweenTries: 2000,
    ...(errorOutput ? { onError: 'continueErrorOutput' } : {}),
    ...(notes ? { notes, notesInFlow: true } : {}),
  };
}

const claudeHttp = (wf, name, pos, notes) => httpNode(wf, name, pos, {
  url: "={{ ($env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages' }}",
  cred: CRED.claude,
  headers: [
    { name: 'anthropic-version', value: '2023-06-01' },
    { name: 'anthropic-beta', value: 'server-side-fallback-2026-07-01' },
  ],
  body: '={{ JSON.stringify($json.claudeRequest) }}', timeout: 90000, errorOutput: true, notes,
});

const mondayHttp = (wf, name, pos, field = 'mondayRequest') => httpNode(wf, name, pos, {
  url: "={{ $env.MONDAY_API_URL || 'https://api.monday.com/v2' }}",
  cred: CRED.monday,
  headers: [{ name: 'API-Version', value: '2024-10' }],
  body: `={{ JSON.stringify($json.${field}) }}`,
});

function respondNode(wf, name, pos, code, bodyExpr) {
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: pos,
    parameters: { respondWith: 'json', responseBody: bodyExpr, options: { responseCode: code } },
  };
}

function cond(id, left, operator, right) {
  return { id, leftValue: left, rightValue: right ?? '', operator };
}
const conditionsBlock = (conditions) => ({
  options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
  conditions, combinator: 'and',
});

function switchNode(wf, name, pos, field, outputs) {
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.switch', typeVersion: 3.2, position: pos,
    parameters: {
      rules: {
        values: outputs.map((value) => ({
          conditions: conditionsBlock([
            cond(uuid(wf + name + value), `={{ $json.${field} }}`, { type: 'string', operation: 'equals' }, value),
          ]),
          renameOutput: true, outputKey: value,
        })),
      },
      options: {},
    },
  };
}

function ifNode(wf, name, pos, leftExpr, operator) {
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.if', typeVersion: 2.2, position: pos,
    parameters: { conditions: conditionsBlock([cond(uuid(wf + name + 'c'), leftExpr, operator)]), options: {} },
  };
}

function notifyCall(wf, name, pos) {
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.1, position: pos,
    parameters: {
      source: 'database',
      workflowId: { __rl: true, value: IDS.notify, mode: 'id' },
      mode: 'once',
      options: { waitForSubWorkflow: true },
    },
    onError: 'continueRegularOutput',
  };
}

function sticky(wf, name, pos, content, width = 420, height = 220) {
  return {
    id: uuid(wf + name), name, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: pos,
    parameters: { content, width, height },
  };
}

// connections helper: link([from, outputIndex], to)
function connections(pairs) {
  const out = {};
  for (const [from, index, to] of pairs) {
    out[from] ??= { main: [] };
    while (out[from].main.length <= index) out[from].main.push([]);
    out[from].main[index].push({ node: to, type: 'main', index: 0 });
  }
  return out;
}

function workflow(id, name, nodes, links, extraSettings = {}) {
  return {
    id, name, active: false, nodes, connections: connections(links),
    settings: {
      executionOrder: 'v1', timezone: 'America/El_Salvador',
      saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all', saveManualExecutions: true,
      callerPolicy: 'workflowsFromSameOwner',
      ...(id === IDS.errorHandler ? {} : { errorWorkflow: IDS.errorHandler }),
      ...extraSettings,
    },
    pinData: {}, tags: [], meta: { templateCredsSetupCompleted: false },
  };
}

const truthy = { type: 'boolean', operation: 'true', singleValue: true };
const notEmpty = { type: 'string', operation: 'notEmpty', singleValue: true };

// ---------- 00 · Error handler ----------
const W0 = IDS.errorHandler;
const errorHandler = workflow(W0, '00 · Error handler', [
  sticky(W0, 'About', [-40, -260], '## Global error handler\nEvery other workflow names this one as its error workflow. It posts the failed workflow, node, error and execution link to the team chat. It never forwards input data, so no customer details leave n8n.'),
  { id: uuid(W0 + 'Error Trigger'), name: 'Error Trigger', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: [0, 0], parameters: {} },
  codeNode(W0, 'Format alert', [220, 0], [notify.formatErrorAlert], 'return [{ json: formatErrorAlert($input.first().json) }];'),
  httpNode(W0, 'Post alert to team chat', [440, 0], { url: '={{ $env.NOTIFY_WEBHOOK_URL }}', body: '={{ JSON.stringify({ text: $json.text }) }}' }),
], [['Error Trigger', 0, 'Format alert'], ['Format alert', 0, 'Post alert to team chat']]);

// ---------- 10 · Notify (sub-workflow) ----------
const W10 = IDS.notify;
const notifySub = workflow(W10, '10 · Notify team (sub-workflow)', [
  sticky(W10, 'About', [-40, -260], '## Notify team\nCalled by the other workflows with `{ title, text, severity }`. One place to format and deliver messages: swapping Slack for email or WhatsApp is a change to this workflow only.'),
  { id: uuid(W10 + 'When called by another workflow'), name: 'When called by another workflow', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1, position: [0, 0], parameters: { inputSource: 'passthrough' } },
  codeNode(W10, 'Format message', [220, 0], [notify.formatNotification], 'return $input.all().map((item) => ({ json: formatNotification(item.json.notification || item.json) }));'),
  httpNode(W10, 'Post to team chat', [440, 0], { url: '={{ $env.NOTIFY_WEBHOOK_URL }}', body: '={{ JSON.stringify({ text: $json.text }) }}' }),
], [['When called by another workflow', 0, 'Format message'], ['Format message', 0, 'Post to team chat']]);

// ---------- 01 · Lead intake ----------
const W1 = IDS.leadIntake;
const leadIntake = workflow(W1, '01 · Lead intake: validate, dedupe, AI scoring, monday.com', [
  sticky(W1, 'About', [-40, -320], '## Lead intake\n1. Validate and normalize the form (honeypot for bots).\n2. Dedupe by email in monday.com, so a resent form never creates a second item.\n3. Claude scores the lead with a strict JSON schema; code guardrails check every field.\n4. If Claude is down or unsure, the lead still lands, in **review**.\n5. Hot and review leads notify the team.', 520, 260),
  webhookNode(W1, 'Lead form webhook', [0, 0], 'lead', 'responseNode'),
  codeNode(W1, 'Validate & normalize', [220, 0], [lead.cleanText, lead.validateLead, lead.buildDedupeRequest], `
const result = validateLead($input.first().json.body, new Date().toISOString());
if (result.status === 'valid') {
  result.mondayRequest = buildDedupeRequest(result.lead.email, $env.MONDAY_BOARD_ID, $env.MONDAY_EMAIL_COLUMN || 'email');
}
return [{ json: result }];`),
  switchNode(W1, 'Validation result', [440, 0], 'status', ['valid', 'invalid', 'spam']),
  respondNode(W1, 'Respond 422 invalid', [660, 200], 422, "={{ JSON.stringify({ status: 'invalid', errors: $json.errors }) }}"),
  respondNode(W1, 'Respond 200 (bot, ignored)', [660, 380], 200, "={{ JSON.stringify({ status: 'received' }) }}"),
  mondayHttp(W1, 'Find duplicate in monday', [660, 0]),
  codeNode(W1, 'Check duplicate', [880, 0], [lead.assertMondayOk, lead.isDuplicate, lead.buildClassificationRequest], `
const duplicate = isDuplicate($input.first().json);
const found = $('Validate & normalize').first().json.lead;
return [{ json: { duplicate, lead: found, claudeRequest: duplicate ? null : buildClassificationRequest(found, $env.CLAUDE_MODEL) } }];`),
  ifNode(W1, 'Is duplicate?', [1100, 0], '={{ $json.duplicate }}', truthy),
  respondNode(W1, 'Respond 200 duplicate', [1320, -180], 200, "={{ JSON.stringify({ status: 'duplicate' }) }}"),
  claudeHttp(W1, 'Classify with Claude', [1320, 0], 'Structured output (JSON schema). Retries 3x; on failure the error output still sends the lead to review.'),
  codeNode(W1, 'Apply guardrails', [1540, 0], [claude.extractClaudeJson, lead.decideRoute, lead.buildMondayLeadItem], `
const found = $('Check duplicate').first().json.lead;
const record = decideRoute($input.first().json, found);
return [{ json: { record, mondayRequest: buildMondayLeadItem(record, $env.MONDAY_BOARD_ID) } }];`),
  mondayHttp(W1, 'Create monday item', [1760, 0]),
  codeNode(W1, 'Read item id', [1980, 0], [lead.assertMondayOk, lead.leadNotification], `
const data = assertMondayOk($input.first().json);
const record = $('Apply guardrails').first().json.record;
const itemId = data.create_item ? data.create_item.id : null;
if (!itemId) throw new Error('monday.com did not return an item id');
return [{ json: { route: record.route, itemId, notification: leadNotification(record, itemId) } }];`),
  switchNode(W1, 'Route by priority', [2200, 0], 'route', ['hot', 'review', 'warm', 'cold']),
  notifyCall(W1, 'Notify team', [2420, -100]),
  respondNode(W1, 'Respond 201 created', [2640, 0], 201, "={{ JSON.stringify({ status: 'created', route: $('Read item id').first().json.route, itemId: $('Read item id').first().json.itemId }) }}"),
], [
  ['Lead form webhook', 0, 'Validate & normalize'],
  ['Validate & normalize', 0, 'Validation result'],
  ['Validation result', 0, 'Find duplicate in monday'],
  ['Validation result', 1, 'Respond 422 invalid'],
  ['Validation result', 2, 'Respond 200 (bot, ignored)'],
  ['Find duplicate in monday', 0, 'Check duplicate'],
  ['Check duplicate', 0, 'Is duplicate?'],
  ['Is duplicate?', 0, 'Respond 200 duplicate'],
  ['Is duplicate?', 1, 'Classify with Claude'],
  ['Classify with Claude', 0, 'Apply guardrails'],
  ['Classify with Claude', 1, 'Apply guardrails'],
  ['Apply guardrails', 0, 'Create monday item'],
  ['Create monday item', 0, 'Read item id'],
  ['Read item id', 0, 'Route by priority'],
  ['Route by priority', 0, 'Notify team'],
  ['Route by priority', 1, 'Notify team'],
  ['Route by priority', 2, 'Respond 201 created'],
  ['Route by priority', 3, 'Respond 201 created'],
  ['Notify team', 0, 'Respond 201 created'],
]);

// ---------- 02 · Support hand-off ----------
const W2 = IDS.support;
const supportFlow = workflow(W2, '02 · Support: RAG answer or hand-off to a person', [
  sticky(W2, 'About', [-40, -320], '## Support hand-off\nAsks the Goru Asistente (RAG over the studio docs). If the docs do not cover the question, or the assistant is down, a person gets a monday.com item and a chat alert instead of the customer getting a made-up answer.', 520, 220),
  webhookNode(W2, 'Support webhook', [0, 0], 'support', 'responseNode'),
  codeNode(W2, 'Validate question', [220, 0], [support.validateQuestion], 'return [{ json: validateQuestion($input.first().json.body) }];'),
  switchNode(W2, 'Validation result', [440, 0], 'status', ['valid', 'invalid', 'spam']),
  respondNode(W2, 'Respond 422 invalid', [660, 200], 422, "={{ JSON.stringify({ status: 'invalid', errors: $json.errors }) }}"),
  respondNode(W2, 'Respond 200 (bot, ignored)', [660, 380], 200, "={{ JSON.stringify({ status: 'received' }) }}"),
  httpNode(W2, 'Ask Goru Asistente', [660, 0], {
    url: "={{ ($env.ASSISTANT_URL || 'http://localhost:8080') + '/api/chat' }}",
    body: '={{ JSON.stringify({ question: $json.request.question }) }}', errorOutput: true,
  }),
  codeNode(W2, 'Decide hand-off', [880, 0], [support.needsHuman, support.buildHandoffItem], `
const request = $('Validate question').first().json.request;
const response = $input.first().json;
const decision = needsHuman(response);
return [{ json: {
  ...decision,
  request,
  answer: decision.handoff ? null : response.answer,
  sources: decision.handoff ? [] : response.sources,
  mondayRequest: decision.handoff ? buildHandoffItem(request, decision.reason, $env.MONDAY_BOARD_ID) : null,
} }];`),
  ifNode(W2, 'Needs a person?', [1100, 0], '={{ $json.handoff }}', truthy),
  respondNode(W2, 'Respond with answer', [1320, 180], 200, "={{ JSON.stringify({ status: 'answered', answer: $json.answer, sources: $json.sources }) }}"),
  mondayHttp(W2, 'Create hand-off item', [1320, -100]),
  codeNode(W2, 'Prepare hand-off alert', [1540, -100], [lead.assertMondayOk], `
const data = assertMondayOk($input.first().json);
const decision = $('Decide hand-off').first().json;
const itemId = data.create_item ? data.create_item.id : null;
return [{ json: { itemId, notification: {
  title: 'Customer needs a person',
  text: 'Question: ' + decision.request.question + '\\nReason: ' + decision.reason + (itemId ? '\\nmonday item ' + itemId : ''),
  severity: 'warning',
} } }];`),
  notifyCall(W2, 'Notify team', [1760, -100]),
  respondNode(W2, 'Respond hand-off', [1980, -100], 200, "={{ JSON.stringify({ status: 'handoff', message: $('Decide hand-off').first().json.request.email ? 'Gracias por su pregunta. Una persona del equipo le escribirá a su correo pronto.' : 'Gracias por su pregunta. Una persona del equipo la revisará. Si desea respuesta, déjenos su correo.' }) }}"),
], [
  ['Support webhook', 0, 'Validate question'],
  ['Validate question', 0, 'Validation result'],
  ['Validation result', 0, 'Ask Goru Asistente'],
  ['Validation result', 1, 'Respond 422 invalid'],
  ['Validation result', 2, 'Respond 200 (bot, ignored)'],
  ['Ask Goru Asistente', 0, 'Decide hand-off'],
  ['Ask Goru Asistente', 1, 'Decide hand-off'],
  ['Decide hand-off', 0, 'Needs a person?'],
  ['Needs a person?', 0, 'Create hand-off item'],
  ['Needs a person?', 1, 'Respond with answer'],
  ['Create hand-off item', 0, 'Prepare hand-off alert'],
  ['Prepare hand-off alert', 0, 'Notify team'],
  ['Notify team', 0, 'Respond hand-off'],
]);

// ---------- 03 · Weekly report ----------
const W3 = IDS.weeklyReport;
const weeklyReport = workflow(W3, '03 · Weekly lead report (monday.com BI + AI summary)', [
  sticky(W3, 'About', [-40, -340], '## Weekly report\nEvery Monday at 8:00 (El Salvador time), or on demand through the webhook. Reads **every** board item with cursor pagination, computes the KPIs in code (numbers never come from the AI), then Claude writes a short summary. If Claude fails, the report still goes out with the numbers.', 520, 240),
  { id: uuid(W3 + 'Every Monday 8:00'), name: 'Every Monday 8:00', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, -100],
    parameters: { rule: { interval: [{ field: 'weeks', weeksInterval: 1, triggerAtDay: [1], triggerAtHour: 8, triggerAtMinute: 0 }] } } },
  webhookNode(W3, 'Run now webhook', [0, 100], 'report/run', 'onReceived'),
  codeNode(W3, 'First page request', [220, 0], [report.buildPageRequest], 'return [{ json: { request: buildPageRequest(null, $env.MONDAY_BOARD_ID) } }];'),
  mondayHttp(W3, 'Fetch monday page', [440, 0], 'request'),
  codeNode(W3, 'Read page', [660, 0], [report.readPage, report.buildPageRequest], `
const page = readPage($input.first().json);
return [{ json: { count: page.items.length, cursor: page.cursor || '', request: page.cursor ? buildPageRequest(page.cursor, $env.MONDAY_BOARD_ID) : null } }];`),
  ifNode(W3, 'More pages?', [880, 0], '={{ $json.cursor }}', notEmpty),
  codeNode(W3, 'Compute KPIs', [1100, 100], [report.readPage, report.computeKpis, report.buildSummaryRequest], `
// Collect every page that "Fetch monday page" returned, one run per page.
const items = [];
for (let run = 0; run < 500; run++) {
  let output;
  try { output = $('Fetch monday page').all(0, run); } catch { break; }
  if (!output || output.length === 0) break;
  items.push(...readPage(output[0].json).items);
}
const kpis = computeKpis(items, new Date().toISOString());
return [{ json: { kpis, claudeRequest: buildSummaryRequest(kpis, $env.CLAUDE_MODEL, $env.REPORT_LANGUAGE) } }];`),
  claudeHttp(W3, 'Summarize with Claude', [1320, 100], 'If this fails, the report goes out without the summary.'),
  codeNode(W3, 'Format report', [1540, 100], [claude.extractClaudeText, report.formatReport], `
const kpis = $('Compute KPIs').first().json.kpis;
const response = $input.first().json;
return [{ json: formatReport(kpis, response.error ? null : extractClaudeText(response)) }];`),
  notifyCall(W3, 'Send report', [1760, 100]),
], [
  ['Every Monday 8:00', 0, 'First page request'],
  ['Run now webhook', 0, 'First page request'],
  ['First page request', 0, 'Fetch monday page'],
  ['Fetch monday page', 0, 'Read page'],
  ['Read page', 0, 'More pages?'],
  ['More pages?', 0, 'Fetch monday page'],
  ['More pages?', 1, 'Compute KPIs'],
  ['Compute KPIs', 0, 'Summarize with Claude'],
  ['Summarize with Claude', 0, 'Format report'],
  ['Summarize with Claude', 1, 'Format report'],
  ['Format report', 0, 'Send report'],
]);

const all = {
  '00-error-handler.json': errorHandler,
  '01-lead-intake.json': leadIntake,
  '02-support-handoff.json': supportFlow,
  '03-weekly-report.json': weeklyReport,
  '10-notify-team.json': notifySub,
};
for (const [file, wf] of Object.entries(all)) {
  writeFileSync(new URL(file, outDir), JSON.stringify(wf, null, 2) + '\n');
}
console.log('Built', Object.keys(all).length, 'workflows');
