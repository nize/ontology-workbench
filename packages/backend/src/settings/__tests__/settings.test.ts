import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { SavedDiagram } from '@acme/shared';
import { OxigraphLocalRepository } from '../../sparql/oxigraphLocalRepository.js';
import { GraphStoreService } from '../../sparql/graphStore.service.js';
import { EntitiesService } from '../../entities/entities.service.js';
import { SavedDiagramsService } from '../../saved-diagrams/saved-diagrams.service.js';
import { SettingsService } from '../settings.service.js';

const snapshot: SavedDiagram = {
  version: 1,
  graph: {
    center: 'urn:Order',
    radius: 1,
    truncated: false,
    nodes: [{ id: 'a', iri: 'urn:Order', label: 'Order', isCenter: true, kind: 'class' }],
    edges: []
  },
  positions: { a: { x: 0, y: 0 } },
  expandedIds: [],
  hiddenIds: [],
  unfoldedIds: [],
  options: { cardinalities: false, uml: false },
  layoutPreferences: {}
};

describe('SettingsService', () => {
  it('defaults to an empty exclude list and persists atomic updates alongside saved diagrams', async () => {
    const repository = new OxigraphLocalRepository();
    const settings = new SettingsService(repository);
    const diagrams = new SavedDiagramsService(repository);

    expect(await settings.getSettings()).toEqual({ excludedAnnotations: [] });

    await diagrams.save(snapshot, 'Overview');
    const saved = await settings.updateSettings({
      excludedAnnotations: [
        '  http://www.w3.org/2000/01/rdf-schema#isDefinedBy  ',
        'http://www.w3.org/2004/02/skos/core#editorialNote',
        'http://www.w3.org/2000/01/rdf-schema#isDefinedBy'
      ]
    });

    expect(saved).toEqual({
      excludedAnnotations: [
        'http://www.w3.org/2000/01/rdf-schema#isDefinedBy',
        'http://www.w3.org/2004/02/skos/core#editorialNote'
      ]
    });
    expect(await new SettingsService(repository).getSettings()).toEqual(saved);
    expect(await diagrams.load('Overview')).toEqual(snapshot);

    // Replacing removes previous entries cleanly without touching saved diagrams.
    await settings.updateSettings({ excludedAnnotations: [] });
    expect(await settings.getSettings()).toEqual({ excludedAnnotations: [] });
    expect(await diagrams.load('Overview')).toEqual(snapshot);
  });

  it('rejects malformed payloads and invalid IRIs without overwriting saved settings', async () => {
    const repository = new OxigraphLocalRepository();
    const settings = new SettingsService(repository);
    const initial = { excludedAnnotations: ['http://www.w3.org/2000/01/rdf-schema#isDefinedBy'] };
    await settings.updateSettings(initial);

    for (const invalid of [
      null,
      [],
      {},
      { excludedAnnotations: 'http://example.org/note' },
      { excludedAnnotations: [123] },
      { excludedAnnotations: [''] },
      { excludedAnnotations: ['not-an-iri'] },
      { excludedAnnotations: ['http://example.org/has space'] },
      { excludedAnnotations: ['http://example.org/bad<iri>'] }
    ]) {
      await expect(settings.updateSettings(invalid)).rejects.toBeInstanceOf(BadRequestException);
    }

    expect(await settings.getSettings()).toEqual(initial);
  });

  it('discovers declared and used annotation properties in preferred language', async () => {
    const repository = new OxigraphLocalRepository();
    repository.loadTurtle(`
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
      @prefix skos: <http://www.w3.org/2004/02/skos/core#> .
      @prefix ex: <https://example.org/onto#> .

      ex:internalId a owl:AnnotationProperty ;
        rdfs:label "Internal ID"@en, "Internt ID"@sv .
      ex:Thing a owl:Class ;
        rdfs:label "Thing"@en ;
        skos:editorialNote "Draft"@en ;
        ex:internalId "T-1" .
    `);
    const entities = new EntitiesService(new GraphStoreService(repository));
    const en = await entities.listAnnotationProperties(undefined, 'en');
    expect(en).toContainEqual({ iri: 'https://example.org/onto#internalId', label: 'Internal ID' });
    expect(en).toContainEqual({ iri: 'http://www.w3.org/2004/02/skos/core#editorialNote' });
    expect(en).toContainEqual({ iri: 'http://www.w3.org/2000/01/rdf-schema#label' });
    const sv = await entities.listAnnotationProperties(undefined, 'sv');
    expect(sv).toContainEqual({ iri: 'https://example.org/onto#internalId', label: 'Internt ID' });
  });
});
