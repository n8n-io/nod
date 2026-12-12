import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  api,
  checkTag,
  checks,
  compare,
  event,
  images,
  platforms,
  repository,
  semver,
  upstream,
} from './docker-source.mjs';

const indexType = 'application/vnd.oci.image.index.v1+json';
const manifestType = 'application/vnd.oci.image.manifest.v1+json';
const artifacts = `${process.env.RUNNER_TEMP}/nod-images`;
const planFile = `${artifacts}/publication/plan.json`;
const image = (name) => `ghcr.io/zhgqthomas/${name}`;
const sha256 = (data) => `sha256:${createHash('sha256').update(data).digest('hex')}`;
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const reg = (args, input) =>
  execFileSync('regctl', args, { input, encoding: 'utf8', stdio: 'pipe' });

function digest(ref) {
  try {
    const value = reg(['manifest', 'head', ref]).trim();
    assert.match(value, /^sha256:[a-f0-9]{64}$/);
    return value;
  } catch (error) {
    if (error.stderr?.includes('not found [http 404]')) return null;
    throw error;
  }
}

function manifest(repo, target) {
  assert.match(target, /^sha256:[a-f0-9]{64}$/, `Missing digest for ${repo}`);
  const body = reg(['manifest', 'get', '--format', 'raw-body', `${repo}@${target}`]);
  assert.equal(sha256(body), target, `Digest mismatch for ${repo}`);
  return body;
}

function labels(name, source) {
  return {
    'org.opencontainers.image.title': name,
    'org.opencontainers.image.source': `https://github.com/${repository}`,
    'org.opencontainers.image.revision': source.sha,
    'io.github.zhgqthomas.nod.upstream.version': source.upstream,
    'io.github.zhgqthomas.nod.upstream.revision': source.revision,
  };
}

function stage(name, source) {
  const repo = image(name);
  const manifests = platforms.map((architecture) => {
    const file = `${artifacts}/${architecture}/${name}`;
    const { digest: target, config } = json(`${file}.json`);
    assert.match(target, /^sha256:[a-f0-9]{64}$/);
    reg(['image', 'import', `${repo}@${target}`, `${file}.tar`]);
    const body = manifest(repo, target);
    assert.equal(
      JSON.parse(body).config.digest,
      config,
      `${file}: different from the tested image`,
    );
    return {
      mediaType: manifestType,
      digest: target,
      size: Buffer.byteLength(body),
      platform: { os: 'linux', architecture },
    };
  });
  const body = JSON.stringify({
    schemaVersion: 2,
    mediaType: indexType,
    annotations: labels(name, source),
    manifests,
  });
  reg(
    ['manifest', 'put', '--by-digest', '--content-type', indexType, `${repo}@${sha256(body)}`],
    body,
  );
  return sha256(body);
}

function verify(name, target, source) {
  const repo = image(name);
  const body = manifest(repo, target);
  const index = JSON.parse(body);
  assert.equal(index.mediaType, indexType);
  assert.equal(index.manifests.length, platforms.length);
  const expected = labels(name, source);
  assert.deepEqual(index.annotations, expected, `${repo}: wrong source`);
  for (const arch of platforms) {
    const entry = index.manifests.find(
      ({ platform }) => platform.os === 'linux' && platform.architecture === arch,
    );
    assert.equal(entry?.mediaType, manifestType, `${repo}: missing linux/${arch}`);
    const raw = manifest(repo, entry.digest);
    assert.equal(entry.size, Buffer.byteLength(raw));
    const child = JSON.parse(raw);
    assert.equal(child.mediaType, manifestType);
    const config = reg(['blob', 'get', repo, child.config.digest]);
    assert.equal(sha256(config), child.config.digest);
    const {
      os,
      architecture,
      config: { Labels },
    } = JSON.parse(config);
    assert.equal(`${os}/${architecture}`, `linux/${arch}`, `${repo}: wrong platform`);
    for (const [key, value] of Object.entries(expected))
      assert.equal(Labels[key], value, `${repo}/${arch}: wrong ${key}`);
  }
  return body;
}

function canAdvance(source) {
  if (source.version) {
    const tags = images.map((name) =>
      reg(['tag', 'ls', image(name)])
        .trim()
        .split('\n')
        .filter((v) => semver.test(v)),
    );
    return !tags[0].some(
      (v) => compare(v, source.version) > 0 && tags.every((list) => list.includes(v)),
    );
  }
  for (const name of images) {
    const repo = image(name);
    const current = digest(`${repo}:edge`);
    if (!current) continue;
    const previous = JSON.parse(manifest(repo, current)).annotations[
      'org.opencontainers.image.revision'
    ];
    assert.match(previous, /^[a-f0-9]{40}$/);
    assert.equal(digest(`${repo}:sha-${previous}`), current, `${repo}: unknown edge`);
    const base = execFileSync('git', ['merge-base', previous, source.sha], {
      encoding: 'utf8',
    }).trim();
    if (base !== previous) {
      assert.equal(base, source.sha, 'Divergent edge history');
      return false;
    }
  }
  return true;
}

function prepare(source) {
  const targets = {};
  for (const name of images) {
    targets[name] = source.version
      ? digest(`${image(name)}:sha-${source.sha}`)
      : stage(name, source);
    verify(name, targets[name], source);
  }
  const fixed = source.version || `sha-${source.sha}`;
  const rolling = source.version ? 'latest' : 'edge';
  const tags = canAdvance(source) ? [fixed, rolling] : [fixed];
  const changes = tags.flatMap((tag) =>
    images.map((name) => {
      const ref = `${image(name)}:${tag}`;
      const before = digest(ref);
      if (tag === fixed && before)
        assert.equal(before, targets[name], `${ref}: fixed tag conflict`);
      return { name, ref, before, target: targets[name] };
    }),
  );
  return { source, targets, changes };
}

function unchanged({ ref, before, target }) {
  const current = digest(ref);
  assert.ok(
    current === before || current === target,
    `${ref} changed to ${current}; inspect the saved publication plan`,
  );
  return current === target;
}

function publish({ source, targets, changes }) {
  let complete = false;
  try {
    const bodies = {};
    for (const name of images) {
      if (source.version) assert.equal(digest(`${image(name)}:sha-${source.sha}`), targets[name]);
      bodies[name] = verify(name, targets[name], source);
    }
    changes.forEach(unchanged);
    if (changes.length > images.length)
      assert.ok(canAdvance(source), 'A newer publication superseded this plan');
    for (const change of changes) {
      if (unchanged(change)) continue;
      reg(['manifest', 'put', '--content-type', indexType, change.ref], bodies[change.name]);
      assert.equal(digest(change.ref), change.target, `Readback failed for ${change.ref}`);
    }
    complete = true;
  } finally {
    const lines = [];
    for (const { ref, before, target } of changes) {
      let actual = 'unknown';
      try {
        actual = digest(ref);
      } catch (error) {
        console.error(error.message);
      }
      if (actual !== target) complete = false;
      lines.push(
        `- ${actual === target ? 'Written' : 'Pending'} ${ref}: before ${before}, target ${target}, observed ${actual}`,
      );
    }
    lines.unshift(`### Tag update: ${complete ? 'verified' : 'INCOMPLETE'}`);
    console.log(lines.join('\n'));
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  }
  assert.ok(complete, 'Incomplete tag update');
}

async function release({ source, targets }) {
  await checkTag(source);
  const tag = `v${source.version}`;
  const body = [
    `Fork ${tag}: ${repository}@${source.sha}`,
    `Upstream nod-v${source.upstream}: ${upstream}@${source.revision}`,
    '',
    'Linux amd64 and arm64:',
    ...images.map((name) => `- \`${image(name)}@${targets[name]}\``),
  ].join('\n');
  const existing = await api(`${repository}/releases/tags/${tag}`, { optional: true });
  if (existing) {
    assert.ok(
      !existing.prerelease && !existing.draft && existing.body === body,
      `${tag}: conflicting release notes`,
    );
    return;
  }
  await api(`${repository}/releases`, {
    body: { tag_name: tag, name: tag, body, target_commitish: source.sha, make_latest: 'false' },
  });
}

const source = {
  ...event(),
  upstream: process.env.UPSTREAM_VERSION,
  revision: process.env.UPSTREAM_SHA,
};
const command = process.argv[2];
if (command === 'prepare' && !existsSync(planFile)) {
  const plan = JSON.stringify(prepare(source), null, 2);
  console.log(plan);
  writeFileSync(planFile, plan);
  appendFileSync(process.env.GITHUB_OUTPUT, 'created=true\n');
} else {
  const plan = json(planFile);
  assert.deepEqual(plan.source, source);
  if (command === 'publish') {
    await checks(source);
    publish(plan);
  } else if (command === 'public') {
    for (const { ref, target } of plan.changes)
      assert.equal(digest(ref), target, `${ref}: anonymous read failed`);
    for (const name of images) verify(name, plan.targets[name], source);
  } else if (command === 'release') {
    assert.ok(source.version);
    await release(plan);
  } else assert.equal(command, 'prepare');
}
