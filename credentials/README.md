# Credentials

The workflows reference three n8n credentials by id. Create them in the n8n UI
(Credentials > Add credential > **Header Auth**) with exactly these names, or
import `credentials.example.json` after replacing the placeholder values with
`n8n import:credentials --input=credentials.json` (keep that file out of git).

| Credential name | Header name | Value |
| --- | --- | --- |
| Goru webhook secret | `X-Webhook-Secret` | A long random string. Your form or backend sends it with every request. |
| Anthropic API key | `x-api-key` | Your key from the Claude Console. |
| monday.com API token | `Authorization` | Your monday.com personal API token. |

Secrets live only in n8n's encrypted credential store, never in the workflow JSON.
