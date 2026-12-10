import { BadRequestException } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { GraphStore } from '../sparql/graphStore.js';

export interface OntologyContext {
  id: string;
  store: GraphStore;
  defaultWorkspace?: string;
  /** The original single-repository installation owns its existing workspace-only keys. */
  ownsLegacyState: boolean;
}

// Nest services are singletons. This selection belongs to one HTTP request, including
// asynchronous queries, parallel reads and the work of building a search index.
export const ontologyContext = new AsyncLocalStorage<OntologyContext>();

export function resolveWorkspace(workspace?: string) {
  if (workspace !== undefined && typeof workspace !== 'string') throw new BadRequestException('Expected one workspace');
  const active = ontologyContext.getStore();
  return workspace ?? (active ? active.defaultWorkspace : process.env.DEFAULT_WORKSPACE);
}

export function workspaceCacheKey(workspace?: string) {
  return JSON.stringify([ontologyContext.getStore()?.id, workspace ?? null]);
}
