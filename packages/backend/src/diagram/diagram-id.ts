import { createHash } from 'node:crypto';

export function diagramId(parts: Array<string | number>): string {
  const hash = createHash('sha256');
  for (const part of parts) {
    hash.update(String(part));
    hash.update('|');
  }
  return hash.digest('hex').slice(0, 16);
}
