import { areaLabels, memoryAreas, noteChars, type MemoryArea } from '../../shared/memory';

const areaKey: Record<MemoryArea, string> = {
  about: 'memory.areaAbout',
  preferences: 'memory.areaPreferences',
  people: 'memory.areaPeople',
  routines: 'memory.areaRoutines',
  lessons: 'memory.areaLessons',
};

export function memoryImportPrompt(t: (key: string, params?: Record<string, string>) => string) {
  return [
    t('memory.importPromptIntro'),
    '',
    t('memory.importPromptFormat', { bullet: '- ' }),
    '',
    ...(['about', 'preferences', 'people', 'routines'] as const).map(
      (area) => `## ${t(areaKey[area])}`,
    ),
    '',
    t('memory.importPromptPrivacy'),
  ].join('\n');
}

const headings = new Map<string, MemoryArea>(
  memoryAreas.flatMap((area) => [
    [area, area],
    [areaLabels[area].toLowerCase(), area],
  ]),
);

export type ImportedNote = { area: MemoryArea; text: string };

export function parseMemoryImport(
  text: string,
  localizedLabels: Partial<Record<MemoryArea, string>> = {},
): ImportedNote[] {
  const availableHeadings = new Map(headings);
  for (const area of memoryAreas) {
    const label = localizedLabels[area];
    if (label) availableHeadings.set(label.toLowerCase(), area);
  }
  let area: MemoryArea = 'about';
  const rows = text.split(/\r?\n/).flatMap((row) => {
    const heading = /^#{1,6}\s+(.+?)[\s:#]*$/.exec(row);
    if (heading) {
      area = availableHeadings.get(heading[1]!.toLowerCase()) ?? 'about';
      return [];
    }
    const bullet = /^(?:[-*•]|\d+[.)])\s+(.*\S)/.exec(row);
    const line = (bullet?.[1] ?? row).replace(/\s+/g, ' ').trim();
    return line && !line.startsWith('```') && line.length <= noteChars
      ? [{ area, text: line, bullet: !!bullet }]
      : [];
  });
  const bullets = rows.some((row) => row.bullet);
  return rows.flatMap(({ bullet, ...note }) => (bullet || !bullets ? [note] : []));
}
