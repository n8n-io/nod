export default async function* verifyReporter(source) {
  for await (const { type, data } of source) {
    if ((type !== 'test:pass' && type !== 'test:fail') || data.details?.type === 'suite') continue;
    const result =
      data.skip !== undefined || data.todo !== undefined
        ? 'skipped'
        : type === 'test:fail'
          ? 'failed'
          : 'passed';
    yield `${JSON.stringify({ file: data.file, name: data.name, result })}\n`;
  }
}
