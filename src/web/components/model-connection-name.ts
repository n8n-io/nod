import type { ModelConnection } from '../../shared/models';
import { modelSource } from '../../shared/models';

export function connectionName(connection: ModelConnection, short = false) {
  if (!connection.keyEnding) return connection.label;
  const key = `Key …${connection.keyEnding}`;
  return short && connection.label === modelSource(connection)
    ? key
    : `${connection.label} · ${key}`;
}
