import type { ApplicationServer, ApplicationServices } from './application-services.ts';
import { logFailure } from './failure-log.ts';
import { stopThreadWorkers } from './thread.ts';

export async function startApplication(
  app: ApplicationServer,
  services: ApplicationServices,
  startThreadConsumers: (() => Promise<void>) | undefined,
) {
  const {
    options,
    personal,
    triage,
    onboardingSuggestions,
    adapters,
    admission,
    integrations,
    consumers,
    discovered,
    activity,
    stopConnectionInventory,
    getChannels,
    runtime,
    ledger,
    artifacts,
    captureAnalytics,
    analytics,
    diagnostics,
    memory,
    proactivity,
  } = services;
  if (options.workers !== false) {
    await personal.startWorkers();
    if (options.heartbeat !== false) await triage.initializeHeartbeat();
  }
  await startThreadConsumers?.();
  await onboardingSuggestions.initialize();
  if (adapters.model.configured)
    void admission.run(integrations.resumeWritingStyle)?.catch(() => {});
  let closingConsumers: Promise<void> | undefined;
  app.addHook('preClose', async () => {
    admission.close();
    closingConsumers = consumers.close();
    void closingConsumers.catch(() => {});
  });
  async function finishWork() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([closingConsumers, admission.drain(Date.now() + 30_000)]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Application work did not finish.')), 30_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (options.modelRefresh) adapters.models?.startCatalogRefresh();
  app.addHook('onReady', async () => {
    void discovered.servers().catch((error) => logFailure('mcp_tool_list_preload', error));
    return activity.start();
  });
  app.addHook('onClose', async () => {
    stopConnectionInventory();
    const failures: unknown[] = [];
    for (const close of [
      () => adapters.integrationBrowser?.close(),
      () => adapters.localSpeech?.close(),
      () => getChannels()?.close(),
      () => activity.close(),
      () => stopThreadWorkers(),
      finishWork,
      () => runtime.dispose(),
      () => ledger.flush(),
      () => artifacts.close(),
      () => {
        const seconds = process.uptime();
        captureAnalytics({
          event: 'runtime_stopped',
          properties: {
            uptime: seconds < 3600 ? 'under_1h' : seconds < 86_400 ? 'under_1d' : 'over_1d',
          },
        });
      },
      () => analytics.shutdown(),
      () => adapters.telemetry?.shutdown(),
      () => diagnostics.log?.close(),
      () => diagnostics.failures?.close(),
    ]) {
      try {
        await close();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new Error('Some application resources could not close.');
  });
  return {
    app,
    personal,
    memory,
    triage,
    proactivity,
    integrations,
    channels: getChannels(),
  };
}
