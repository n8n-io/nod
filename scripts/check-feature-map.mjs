import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const mapPath = 'scripts/feature-map.json';
const pages = 'src/web/pages';
const map = JSON.parse(readFileSync(resolve(root, mapPath), 'utf8'));
const failures = [];

function exists(path) {
  return typeof path === 'string' && path !== '' && existsSync(resolve(root, path));
}

function filesUnder(path) {
  if (!statSync(resolve(root, path)).isDirectory()) return [path];
  return readdirSync(resolve(root, path)).flatMap((name) => filesUnder(`${path}/${name}`));
}

function covers(listed, file) {
  return file === listed || file.startsWith(`${listed}/`);
}

function text(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function list(value) {
  return Array.isArray(value) && value.length > 0 && value.every(text);
}

const features = Object.entries(map.features ?? {});
const shared = Object.entries(map.shared ?? {});
const flows = Object.entries(map.flows ?? {});

for (const [id, feature] of features) {
  const at = `Feature "${id}" in ${mapPath}`;
  if (!text(feature.name) || !text(feature.where))
    failures.push(
      `${at} needs "name" (what the user calls it) and "where" (how the user reaches it).`,
    );
  if (!list(feature.current))
    failures.push(`${at} needs "current": the files and folders that hold its web code today.`);
  for (const path of feature.current ?? [])
    if (!exists(path))
      failures.push(
        `${at} lists ${path} under "current", but it does not exist. Write the path the code has now.`,
      );
  if (feature.planned !== undefined && feature.planned !== `src/web/features/${id}`)
    failures.push(`${at} has "planned": ${feature.planned}. Use src/web/features/${id}.`);
  if (exists(feature.planned))
    failures.push(
      `${at} still calls ${feature.planned} planned, but the folder exists. List it under "current", remove the paths that moved into it and delete "planned".`,
    );
  if (feature.planned === undefined && !feature.current?.includes(`src/web/features/${id}`))
    failures.push(
      `${at} has no "planned" folder and is not in src/web/features/${id}. Add "planned": "src/web/features/${id}" until the code moves.`,
    );
}

for (const [path, target] of shared) {
  if (!exists(path))
    failures.push(
      `"shared" in ${mapPath} lists ${path}, but it does not exist. Remove the entry or write the path the file has now.`,
    );
  if (!text(target))
    failures.push(`"shared" in ${mapPath} needs the folder ${path} is planned to move to.`);
}

for (const file of filesUnder(pages)) {
  const owners = features
    .filter(([, feature]) => (feature.current ?? []).some((listed) => covers(listed, file)))
    .map(([id]) => id);
  if (shared.some(([path]) => path === file)) owners.push('shared');
  if (owners.length === 0)
    failures.push(
      `${file} belongs to no feature. Add it to the "current" list of its feature in ${mapPath}, or to "shared" when two or more features use it.`,
    );
  if (owners.length > 1)
    failures.push(
      `${file} is listed under ${owners.join(' and ')} in ${mapPath}. Keep it under one.`,
    );
}

for (const [id, flow] of flows) {
  const at = `Flow "${id}" in ${mapPath}`;
  if (!text(flow.name)) failures.push(`${at} needs "name": what the user does, in their words.`);
  if (!map.features?.[flow.feature])
    failures.push(
      `${at} has "feature": ${flow.feature}, which is not in "features". Use one of: ${features.map(([feature]) => feature).join(', ')}.`,
    );
  if (!list(flow.code))
    failures.push(
      `${at} needs "code": every file and folder the flow runs through, on the server and in the web app.`,
    );
  for (const path of flow.code ?? [])
    if (!exists(path))
      failures.push(
        `${at} lists ${path} under "code", but it does not exist. Write the path the code has now.`,
      );
  const verify = flow.verify ?? {};
  if (!list(verify.tests))
    failures.push(`${at} needs "verify.tests": the test files that prove the flow works.`);
  for (const path of verify.tests ?? [])
    if (!exists(path))
      failures.push(
        `${at} lists ${path} under "verify.tests", but it does not exist. Name the test file that covers the flow now.`,
      );
  if (!text(verify.open) || !verify.open.startsWith('/'))
    failures.push(`${at} needs "verify.open": the address where the flow starts, such as /tasks.`);
  if (!list(verify.steps))
    failures.push(`${at} needs "verify.steps": what to do in the interface, one action per entry.`);
  if (!text(verify.expect))
    failures.push(`${at} needs "verify.expect": what the user must see when the flow works.`);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else console.log(`Feature map passed: ${features.length} features, ${flows.length} flows.`);
