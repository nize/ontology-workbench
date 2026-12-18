import { BadRequestException, Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { WorkbenchSettings } from '@acme/shared';
import type { GraphStore, SparqlBinding } from '../sparql/graphStore.js';
import { WORKBENCH_STORE } from '../state/store.js';

const PREFIX = 'PREFIX wb: <urn:ontology-workbench:settings:>';
const SETTINGS_GRAPH: SparqlBinding = { type: 'iri', value: 'urn:ontology-workbench:settings' };
const SETTINGS_SUBJECT: SparqlBinding = { type: 'iri', value: 'urn:ontology-workbench:settings:app' };
const MAX_EXCLUDED_ANNOTATIONS = 500;
const MAX_IRI_LENGTH = 2048;
const VALID_IRI = /^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>"{}|\\^`]+$/;

function normalizeExcludedAnnotations(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new BadRequestException('excludedAnnotations must be a list of IRIs');
  }
  if (value.length > MAX_EXCLUDED_ANNOTATIONS) {
    throw new BadRequestException(`At most ${MAX_EXCLUDED_ANNOTATIONS} excluded annotations are supported`);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new BadRequestException('Every excluded annotation must be a string IRI');
    }
    const iri = item.trim();
    if (!iri || iri.length > MAX_IRI_LENGTH || /[\u0000-\u001f\u007f]/u.test(iri) || !VALID_IRI.test(iri)) {
      throw new BadRequestException(`Invalid annotation IRI: ${iri || '(empty)'}`);
    }
    if (!seen.has(iri)) {
      seen.add(iri);
      result.push(iri);
    }
  }
  return result;
}

function parseSettingsInput(input: unknown): WorkbenchSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException('Settings payload must be an object');
  }
  const record = input as Record<string, unknown>;
  return {
    excludedAnnotations: normalizeExcludedAnnotations(record.excludedAnnotations)
  };
}

@Injectable()
export class SettingsService {
  constructor(@Inject(WORKBENCH_STORE) private readonly store: GraphStore) {}

  async getSettings(): Promise<WorkbenchSettings> {
    const rows = await this.store.select(`${PREFIX}
      SELECT ?payload WHERE { GRAPH {{graph}} { {{subject}} wb:payload ?payload } }
    `, { graph: SETTINGS_GRAPH, subject: SETTINGS_SUBJECT });
    if (!rows.length) {
      return { excludedAnnotations: [] };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rows[0].payload.value);
    } catch {
      throw new InternalServerErrorException('Workbench settings contain unreadable data');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new InternalServerErrorException('Unsupported workbench settings format');
    }
    const raw = (parsed as Record<string, unknown>).excludedAnnotations;
    const excludedAnnotations = Array.isArray(raw)
      ? [...new Set(raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim()))]
      : [];
    return { excludedAnnotations };
  }

  async updateSettings(input: unknown): Promise<WorkbenchSettings> {
    const settings = parseSettingsInput(input);
    const payload = JSON.stringify({ version: 1, ...settings });
    await this.store.update(`${PREFIX}
      WITH {{graph}}
      DELETE { {{subject}} ?p ?o }
      INSERT { {{subject}} wb:payload {{payload}} }
      WHERE { OPTIONAL { {{subject}} ?p ?o } }
    `, { graph: SETTINGS_GRAPH, subject: SETTINGS_SUBJECT, payload });
    return settings;
  }
}
