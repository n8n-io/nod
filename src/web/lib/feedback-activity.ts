const recorded = new Set([
  'screen',
  'request_failed',
  'ui_error',
  'connection_changed',
  'model_connection_changed',
  'service_used',
]);

export const feedbackActivity = {
  entries: [] as Array<{ at: number; event: string; properties: unknown }>,
  record(event: string, properties: unknown) {
    if (!recorded.has(event)) return;
    this.entries.push({ at: Date.now(), event, properties });
    if (this.entries.length > 500) this.entries.shift();
  },
  clear() {
    this.entries.length = 0;
  },
};
