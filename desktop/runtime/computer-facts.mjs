export async function containerFacts(runDocker, name, container) {
  const [containerState, exitCode, outOfMemory, ...reason] = (
    await runDocker([
      'inspect',
      '--format',
      '{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.State.Error}}',
      name,
    ])
  ).split(' ');
  return {
    container,
    containerState,
    containerExitCode: Number(exitCode),
    outOfMemory: outOfMemory === 'true',
    reason: reason.join(' '),
  };
}
