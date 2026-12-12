// Helpers for calling the Claude Messages API from n8n.
// Every function is self-contained so the build script can paste it into a Code node.

export function extractClaudeJson(response) {
  if (!response || typeof response !== 'object' || !Array.isArray(response.content)) {
    return { ok: false, reason: 'ai_unavailable' };
  }
  if (response.stop_reason === 'refusal') return { ok: false, reason: 'ai_refused' };
  if (response.stop_reason === 'max_tokens') return { ok: false, reason: 'ai_truncated' };
  const textBlock = response.content.find((block) => block && block.type === 'text');
  if (!textBlock || typeof textBlock.text !== 'string') return { ok: false, reason: 'ai_empty' };
  try {
    const data = JSON.parse(textBlock.text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'invalid_json' };
    return { ok: true, data };
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
}

export function extractClaudeText(response) {
  if (!response || !Array.isArray(response.content) || response.stop_reason === 'refusal') return null;
  const text = response.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
  return text || null;
}
