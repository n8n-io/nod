import { setTimeout as delay } from 'node:timers/promises';
import { request } from 'node:https';
import { z } from 'zod';
import { DiscoveredSignInRequired, type NativeApp } from '../ports/discovered.ts';
import { fileBytes } from '../shared/files.ts';
import { appFile } from './app-files.ts';
import { ownerAddress, safeRemoteFetch } from './discovered/remote.ts';

const path = z
  .string()
  .startsWith('/')
  .max(4096)
  .refine(
    (value) =>
      !value
        .split('/')
        .slice(1)
        .some(
          (part) => !part || part === '.' || part === '..' || /[\\\u0000-\u001f\u007f]/.test(part),
        ),
  );
const page = {
  offset: z.int().nonnegative().optional(),
  limit: z.int().min(1).max(100).optional(),
};
const leaf = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^/\\\u0000-\u001f\u007f"]+$/)
  .refine((v) => v !== '.' && v !== '..' && v.trim() === v && v.toLowerCase() !== '#recycle');
const destination = path.refine(
  (v) => !v.split('/').some((part) => part.toLowerCase() === '#recycle'),
);
const item = destination.refine((v) => v.split('/').length >= 3);
const writes = {
  create_folder: [
    'Create one new folder inside an existing NAS folder.',
    z.strictObject({ folder: destination, name: leaf }),
  ],
  rename_item: [
    'Rename one NAS file or folder in place. Supply a single new name.',
    z.strictObject({ path: item, name: leaf }),
  ],
  move_item: [
    'Move a NAS file or folder to an existing destination folder without overwriting.',
    z.strictObject({ path: item, destination }),
  ],
  trash_item: [
    'Move one NAS file or folder to its shared folder’s #recycle directory. Never permanently delete.',
    z.strictObject({ path: item }),
  ],
  upload_file: [
    'Upload one Nod workspace file to an existing NAS folder without overwriting. Specify its destination filename in file.name.',
    z.strictObject({
      folder: destination,
      file: z.strictObject({
        workspaceFile: z.string().min(1).max(4096),
        name: leaf,
        mimeType: z.string().regex(/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/),
        size: z.int().nonnegative().optional(),
      }),
    }),
  ],
} as const;
const operations = {
  ...writes,
  list_shares: ['List shared folders visible to the DSM account.', z.strictObject(page)],
  list_folder: [
    'List files and subfolders at an absolute File Station path.',
    z.strictObject({ folder: path, ...page }),
  ],
  search_files: [
    'Search recursively in a shared folder by filename or glob.',
    z.strictObject({ folder: path, pattern: z.string().min(1).max(256), ...page }),
  ],
  download_file: [
    'Copy one file into the Nod workspace by absolute path.',
    z.strictObject({ path }),
  ],
} as const;
const entry = z.object({ name: z.string(), path: z.string(), isdir: z.boolean().optional() });
const listing = z.object({ total: z.int(), offset: z.int() });
const messages: Record<number, string> = {
  400: 'Incorrect account or password',
  401: 'Account disabled',
  402: 'Permission denied',
  403: 'Interactive two-step verification required',
  404: 'Two-step verification failed',
};

const identifier = /^[a-z0-9](?:[a-z0-9-]{0,50}[a-z0-9])$/i;
function address(value: string) {
  const link = /^(?:https:\/\/)?quickconnect\.to\/([^/]+)\/?$/i.exec(value);
  const id = link?.[1] ?? value;
  if (identifier.test(id) && id.toLowerCase() !== 'localhost')
    return 'https://' + id.toLowerCase() + '.quickconnect.to';
  if (link || (!value.includes('.') && !value.includes(':')))
    throw new Error('Enter a QuickConnect ID or a direct DSM HTTPS address.');
  const url = URL.parse(value.includes('://') ? value : 'https://' + value);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.hostname === 'quickconnect.to' ||
    url.search ||
    url.hash
  )
    throw new Error('Enter a QuickConnect ID or a direct DSM HTTPS address without a path.');
  return url.origin;
}

export async function resolveFileStation(
  endpoint: string,
  send: typeof fetch,
  signal: AbortSignal,
) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.href !== url.origin + '/webapi')
    throw new Error('Use a direct DSM HTTPS address.');
  const match = /^([^.]+)\.quickconnect\.to$/.exec(url.hostname);
  if (!match) return endpoint;
  const id = match[1];
  if (!identifier.test(id) || url.port) throw new Error('Invalid QuickConnect ID or port.');
  const response = await send('https://global.quickconnect.to/Serv.php', {
    method: 'POST',
    redirect: 'error',
    signal,
    body: JSON.stringify([
      {
        version: 1,
        command: 'request_tunnel',
        id: 'dsm_portal_https',
        serverID: id,
        stop_when_error: false,
        stop_when_success: false,
      },
    ]),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('QuickConnect lookup failed (HTTP ' + response.status + ').');
  }
  const info = await response.json().catch(() => {
    throw new Error('QuickConnect returned invalid JSON.');
  });
  const result = Array.isArray(info) ? info[0] : undefined;
  const errno = z.int().safeParse(result?.errno).data;
  if (errno !== 0)
    throw new Error('QuickConnect lookup failed (code ' + (errno ?? 'missing') + ').');
  const region = result.env?.relay_region;
  const domain = result.service?.relay_dn;
  if (
    typeof region !== 'string' ||
    !/^[a-z0-9]{1,24}$/.test(region) ||
    typeof domain !== 'string' ||
    domain.toLowerCase() !== 'synr-' + region + '.' + id + '.direct.quickconnect.to'
  )
    throw new Error('QuickConnect did not return a matching HTTPS relay for this ID.');
  return 'https://' + id + '.' + region + '.quickconnect.to/webapi';
}

export function fileStation(
  send: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    if (
      url.hostname === 'global.quickconnect.to' ||
      (/^[^.]+\.[a-z0-9]+\.quickconnect\.to$/.test(url.hostname) &&
        !url.hostname.endsWith('.direct.quickconnect.to'))
    )
      return safeRemoteFetch(input, init, undefined, fileBytes + 65536, 0);
    return safeRemoteFetch(
      input,
      init,
      { validate: ownerAddress(url.origin), request },
      fileBytes + 65536,
      0,
    );
  },
): NativeApp {
  return {
    address,
    tools: Object.entries(operations).map(([name, [description, schema]]) => ({
      name,
      description,
      inputSchema: z.toJSONSchema(schema),
      annotations: { readOnlyHint: !Object.hasOwn(writes, name) },
    })),
    async run(endpoint, credential, name, input, signal, readFile) {
      if (!Object.hasOwn(operations, name)) throw new Error('Unknown File Station operation.');
      const args =
        name === 'upload_file'
          ? writes.upload_file[1]
              .extend({
                file: writes.upload_file[1].shape.file.extend({
                  sha256: z.string().regex(/^[0-9a-f]{64}$/),
                  size: z.int().positive().max(fileBytes),
                }),
              })
              .parse(input)
          : operations[name as keyof typeof operations][1].parse(input);
      const upload = 'file' in args ? await readFile?.(args.file) : undefined;
      if ('file' in args && !upload) throw new Error('The workspace file is unavailable.');
      const credentials = z
        .strictObject({ account: z.string().min(1), passwd: z.string().min(1) })
        .parse(JSON.parse(credential));
      const deadline = AbortSignal.timeout(60000);
      const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
      const target = await resolveFileStation(endpoint, send, active);
      let sid = '';
      async function call(
        service: string,
        method: string,
        params: Record<string, string> = {},
        abort = active,
      ) {
        const auth = service === 'Auth';
        const body = new URLSearchParams({
          api: auth ? 'SYNO.API.Auth' : 'SYNO.FileStation.' + service,
          version: auth || service === 'CopyMove' ? '3' : '2',
          method,
          ...params,
          ...(sid && service !== 'Upload' ? { _sid: sid } : {}),
        });
        let payload: URLSearchParams | FormData = body;
        if (service === 'Upload' && upload && 'file' in args) {
          if (!/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/.test(sid))
            throw new Error('DSM returned an invalid session ID for the upload.');
          const form = new FormData();
          for (const [key, value] of body) form.append(key, value);
          form.append(
            'file',
            new Blob([Uint8Array.from(upload)], { type: args.file.mimeType }),
            args.file.name,
          );
          payload = form;
        }
        const response = await send(target + (auth ? '/auth.cgi' : '/entry.cgi'), {
          method: 'POST',
          ...(payload instanceof FormData ? { headers: { Cookie: 'id=' + sid } } : {}),
          body: payload,
          signal: abort,
          redirect: 'error',
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error('DSM ' + method + ' failed (HTTP ' + response.status + ').');
        }
        return response;
      }
      async function data(response: Response, method: string) {
        const result = await response.json().catch(() => {
          throw new Error('DSM ' + method + ' returned invalid JSON.');
        });
        if (result?.success !== true) {
          const code = z.int().safeParse(result?.error?.code).data;
          if (code === 119)
            throw new Error('DSM ' + method + ' failed (code 119: session ID not found).');
          if (method === 'login' && code && messages[code])
            throw new DiscoveredSignInRequired(messages[code] + ' (DSM ' + code + ')');
          const details = z
            .array(z.object({ code: z.int() }))
            .safeParse(result?.error?.errors).data;
          const reasons = details
            ?.slice(0, 5)
            .map((e) => e.code)
            .join(', ');
          throw new Error(
            'DSM ' +
              method +
              ' failed (code ' +
              (code ?? 'missing') +
              (reasons ? ', item codes ' + reasons : '') +
              ').',
          );
        }
        return result.data;
      }
      const login = await call('Auth', 'login', {
        ...credentials,
        session: 'FileStation',
        format: 'sid',
      });
      sid = z
        .string()
        .min(1)
        .parse((await data(login, 'login'))?.sid);
      try {
        if ('file' in args) {
          await data(
            await call('Upload', 'upload', { path: args.folder, create_parents: 'false' }),
            'upload',
          );
          return { path: args.folder + '/' + args.file.name };
        }
        if ('name' in args && 'folder' in args) {
          const { folder, name: folderName } = args;
          const result = await data(
            await call('CreateFolder', 'create', {
              folder_path: JSON.stringify([folder]),
              name: JSON.stringify([folderName]),
              force_parent: 'false',
            }),
            'create',
          );
          return entry.parse(result?.folders?.[0]);
        }
        if ('name' in args && 'path' in args) {
          const { path: source, name: newName } = args;
          const result = await data(
            await call('Rename', 'rename', {
              path: JSON.stringify([source]),
              name: JSON.stringify([newName]),
            }),
            'rename',
          );
          return entry.parse(result?.files?.[0]);
        }
        if ('path' in args && (name === 'move_item' || name === 'trash_item')) {
          const folder =
            'destination' in args ? args.destination : '/' + args.path.split('/')[1] + '/#recycle';
          const start = await data(
            await call('CopyMove', 'start', {
              path: JSON.stringify([args.path]),
              dest_folder_path: JSON.stringify(folder),
              remove_src: 'true',
            }),
            'move',
          );
          const taskid = JSON.stringify(z.string().min(1).parse(start?.taskid));
          for (;;) {
            const status = await data(await call('CopyMove', 'status', { taskid }), 'move status');
            if (z.boolean().parse(status?.finished))
              return { path: folder + '/' + args.path.split('/').at(-1) };
            await delay(500, undefined, { signal: active });
          }
        }
        if ('path' in args) {
          const response = await call('Download', 'download', {
            path: JSON.stringify([args.path]),
            mode: '"download"',
          });
          if (
            !response.headers.get('content-disposition')?.toLowerCase().startsWith('attachment')
          ) {
            await data(response, 'download');
            throw new Error('DSM download did not return an attachment.');
          }
          return {
            content: [
              appFile(
                args.path,
                response.headers.get('content-type'),
                new Uint8Array(await response.arrayBuffer()),
              ),
            ],
          };
        }
        const paging = { offset: String(args.offset ?? 0), limit: String(args.limit ?? 100) };
        if ('folder' in args && 'pattern' in args) {
          const start = await call('Search', 'start', {
            folder_path: JSON.stringify([args.folder]),
            pattern: JSON.stringify(args.pattern),
            recursive: 'true',
          });
          const taskid = JSON.stringify(
            z
              .string()
              .min(1)
              .parse((await data(start, 'search'))?.taskid),
          );
          let finished = false;
          try {
            while (!finished) {
              const result = await data(
                await call('Search', 'list', { taskid, ...paging }),
                'search',
              );
              finished = z.boolean().parse(result?.finished);
              if (finished) return listing.extend({ files: z.array(entry) }).parse(result);
              await delay(500, undefined, { signal: active });
            }
          } finally {
            if (!finished) await cleanup('Search', 'stop', { taskid });
            await cleanup('Search', 'clean', { taskid });
          }
        }
        if ('folder' in args)
          return listing
            .extend({ files: z.array(entry) })
            .parse(
              await data(
                await call('List', 'list', { folder_path: JSON.stringify(args.folder), ...paging }),
                'list',
              ),
            );
        return listing
          .extend({ shares: z.array(entry) })
          .parse(await data(await call('List', 'list_share', paging), 'list_share'));
      } finally {
        await cleanup('Auth', 'logout', { session: 'FileStation' });
      }
      async function cleanup(service: string, method: string, params: Record<string, string>) {
        await call(service, method, params, AbortSignal.timeout(3000))
          .then((r) => r.body?.cancel())
          .catch(() => {});
      }
    },
  };
}
