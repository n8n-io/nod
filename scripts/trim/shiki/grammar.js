export function derive(text, steps) {
  let at = 0;
  return steps
    .map((step) => {
      if (typeof step === 'string') return step;
      at += step[0];
      return text.slice(at, (at += step[1]));
    })
    .join('');
}

export async function matching(code, languages) {
  const modules = await Promise.all(
    languages.filter(([text]) => text.test(code)).map(([, load]) => load()),
  );
  const nested = await Promise.all(modules.map((module) => module.embedded?.(code) ?? []));
  return modules.flatMap((module, index) => [...module.default, ...nested[index]]);
}
