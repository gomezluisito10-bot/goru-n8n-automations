// Notifications: one sub-workflow formats every message, so changing Slack for email is a one-node change.

export function formatNotification(input) {
  const i = input && typeof input === 'object' ? input : {};
  const severity = ['info', 'warning', 'error'].includes(i.severity) ? i.severity : 'info';
  const title = typeof i.title === 'string' && i.title.trim() ? i.title.trim() : 'Notification';
  const text = typeof i.text === 'string' ? i.text : '';
  return { text: '[' + severity.toUpperCase() + '] ' + title + (text ? '\n' + text : ''), severity, title };
}

export function formatErrorAlert(errorData) {
  // Built from the Error Trigger output. Only metadata: no input data, so no customer details leak.
  const d = errorData && typeof errorData === 'object' ? errorData : {};
  const execution = d.execution || {};
  const workflow = d.workflow || {};
  const error = execution.error || d.trigger?.error || {};
  const lines = [
    'Workflow: ' + (workflow.name || 'unknown') + (workflow.id ? ' (' + workflow.id + ')' : ''),
    'Failed node: ' + (execution.lastNodeExecuted || error.node?.name || 'unknown'),
    'Error: ' + String(error.message || 'unknown error').slice(0, 500),
    'Mode: ' + (execution.mode || 'unknown'),
  ];
  if (execution.url) lines.push('Execution: ' + execution.url);
  return { text: '[ERROR] Workflow failed\n' + lines.join('\n'), severity: 'error', title: 'Workflow failed' };
}
