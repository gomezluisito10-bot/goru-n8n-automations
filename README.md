# Goru Studio · n8n automations

Production-style n8n workflows for a small web and automation studio: lead intake with AI scoring,
a support desk that answers from the studio's documents or hands off to a person, and a weekly
BI report from monday.com. Every path is tested in a real n8n instance on every push.

> Portfolio project by **José Luis Gómez Ruano** (Goru Studio). Built with the help of AI tools
> (Claude Code). The tests run against mock services, so no paid account is needed to try it.

## What is inside

| Workflow | What it does |
| --- | --- |
| `01 · Lead intake` | Webhook → validate and normalize → dedupe by email in monday.com → Claude scores the lead (JSON schema) → code guardrails → monday.com item → notify the team on hot leads and anything for review |
| `02 · Support` | Webhook → ask the [Goru Asistente](https://github.com/gomezluisito10-bot/goru-asistente-rag) (RAG) → answer with sources, or create a hand-off item and alert a person when the docs do not cover the question |
| `03 · Weekly report` | Every Monday 8:00 El Salvador time, or on demand → read every board item with cursor pagination → KPIs in code → Claude writes a short summary → send |
| `10 · Notify team` | Sub-workflow every other flow calls. Change the channel (Slack, email, WhatsApp) in one place |
| `00 · Error handler` | Global error workflow. Posts the failed workflow, node, error and execution link. Never forwards input data |

```mermaid
flowchart LR
  F[Web form] -->|X-Webhook-Secret| L[01 Lead intake]
  L --> V{valid?}
  V -- invalid --> R422[422 + fields]
  V -- bot --> R200[quiet 200]
  V -- valid --> D{already in monday?}
  D -- yes --> DUP[200 duplicate]
  D -- no --> C[Claude: JSON schema]
  C -- ok --> G[guardrails]
  C -- error --> G
  G --> M[(monday.com item)]
  M --> P{route}
  P -- hot / review --> N[10 Notify team]
  P -- warm / cold --> OK[201]
  N --> OK
  L -. any failure .-> E[00 Error handler]
```

## Reliability patterns

| Pattern | Where |
| --- | --- |
| Idempotency: a resent form never creates a second item | `Check duplicate` searches monday.com by email before creating |
| Graceful degradation: Claude down still keeps the lead | The Claude node's error output joins the guardrails, which route to **review** |
| Guardrails on AI output: category from a fixed list, score an integer 0–100, non-empty summary | `decideRoute` in `src/lead.js` |
| The model never deletes data: AI "spam" goes to a person | `decideRoute` |
| Prompt injection: the lead is wrapped as data and the system prompt says never to follow it | `buildClassificationRequest` |
| monday.com returns GraphQL errors with HTTP 200, so the body is checked too | `assertMondayOk` |
| Retries with backoff on every external call (3 tries, 2 s apart) | every HTTP node |
| Global error workflow with an actionable alert and no customer data | `00 · Error handler` |
| Cursor pagination over the whole board | `03 · Weekly report` loop |
| Numbers come from code, the AI only writes the prose | `computeKpis` then `buildSummaryRequest` |
| Secrets only in n8n credentials; URLs and ids in env | `credentials/`, `.env.example` |
| Explicit time zone | workflow settings `America/El_Salvador` |

## How the code is organized

The logic of every Code node lives in plain JavaScript modules in `src/`, with unit tests.
`scripts/build.mjs` generates the importable n8n exports in `workflows/` from those modules,
so the code in n8n is the same code the tests cover. CI fails if the committed exports are
out of date.

```
src/            lead.js, support.js, report.js, notify.js, claude.js
scripts/        build.mjs (writes workflows/*.json)
workflows/      n8n exports, ready to import
test/unit/      node:test for every helper
test/e2e/       mock services + a runner that drives a real n8n
credentials/    how to create the 3 credentials (no secrets)
```

## Tests

- `npm test`: 15 unit tests.
- `npm run test:e2e`: imports the workflows into a throwaway n8n 2.50.9, points them at
  mock Claude, monday.com, chat and assistant services, and checks 14 paths end to end:
  missing secret, hot lead, structured-output request shape, duplicate, invalid, honeypot,
  cold lead, Claude down, non-JSON answer, AI-flagged spam, monday.com outage → error alert,
  support answered, support hand-off, weekly report across several pages.

```bash
npm test
mkdir -p ~/n8n && (cd ~/n8n && npm init -y && npm install n8n@2.50.9)   # needs Node 24
N8N_BIN=~/n8n/node_modules/n8n/bin/n8n npm run test:e2e
```

## Run it

1. `cp .env.example .env` and fill in the board id, chat webhook and assistant URL.
2. `docker compose up -d` and open http://localhost:5678.
3. Create the three credentials described in `credentials/README.md`.
4. Import the files in `workflows/` (or `n8n import:workflow --separate --input=workflows`).
5. Publish `10`, `00`, then `01`, `02`, `03`.

monday.com board columns used: `email` (Email), `status` (Status with labels hot, warm, cold,
review, handoff), `numbers` (Numbers), `text` (Text), `long_text` (Long text).

Send a lead:

```bash
curl -X POST http://localhost:5678/webhook/lead \
  -H 'X-Webhook-Secret: <your secret>' -H 'content-type: application/json' \
  -d '{"name":"Ana","email":"ana@example.com","message":"Necesito una tienda online, tengo presupuesto."}'
```

## Design decisions

- **Code nodes for logic, native nodes for I/O.** Validation and guardrails are easier to test and
  review as code; webhooks, HTTP calls, routing and sub-workflows stay visual.
- **HTTP Request for Claude instead of a community node.** Full control over structured output,
  `effort`, server-side fallbacks and headers, and nothing extra to install.
- **One notify sub-workflow.** Channels change; flows should not.
- **Review queue instead of silent drops.** Anything the system is unsure about reaches a person.
