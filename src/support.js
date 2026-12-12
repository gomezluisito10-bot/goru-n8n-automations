// Support hand-off: answer from the Goru knowledge base, or hand the question to a person.

export function validateQuestion(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (typeof b.website === 'string' && b.website.trim() !== '') return { status: 'spam' };
  const question = typeof b.question === 'string' ? b.question.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase().slice(0, 254) : '';
  const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  const errors = [];
  if (question.length < 2 || question.length > 500) errors.push('question');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.push('email');
  if (errors.length > 0) return { status: 'invalid', errors };
  return { status: 'valid', request: { question, email, name } };
}

export function needsHuman(assistantResponse) {
  // The assistant answers with no sources when the documents do not cover the question.
  if (!assistantResponse || assistantResponse.error) return { handoff: true, reason: 'assistant_unavailable' };
  if (typeof assistantResponse.answer !== 'string' || assistantResponse.answer.trim() === '') {
    return { handoff: true, reason: 'empty_answer' };
  }
  if (!Array.isArray(assistantResponse.sources) || assistantResponse.sources.length === 0) {
    return { handoff: true, reason: 'not_in_knowledge_base' };
  }
  return { handoff: false, reason: 'answered' };
}

export function buildHandoffItem(request, reason, boardId) {
  const columnValues = {
    email: request.email ? { email: request.email, text: request.email } : null,
    status: { label: 'handoff' },
    text: 'support',
    long_text: { text: 'Question: ' + request.question + '\nReason: ' + reason },
  };
  if (!columnValues.email) delete columnValues.email;
  return {
    query:
      'mutation ($board: ID!, $name: String!, $values: JSON!) { create_item (board_id: $board, item_name: $name, column_values: $values) { id } }',
    variables: {
      board: String(boardId),
      name: 'Support: ' + (request.name || request.email || 'anonymous'),
      values: JSON.stringify(columnValues),
    },
  };
}
