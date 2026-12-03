import { register } from 'tsx/esm/api';
import { trustSystemCertificates } from './system-certificates.mjs';
import { useEnvironmentProxy } from './system-proxy.mjs';

process.parentPort?.postMessage({ type: 'nod-starting', step: 'loading' });
trustSystemCertificates();
await useEnvironmentProxy();
register();
await import('../../src/server/index.ts');
