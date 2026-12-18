import 'reflect-metadata';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';

import { DiagramModule } from '../diagram.module.js';
import { DiagramService, DIAGRAM_MAX_EDGES } from '../diagram.service.js';
import { EntitiesService } from '../../entities/entities.service.js';
import { GraphStoreService } from '../../sparql/graphStore.service.js';
import { GraphStoreModule } from '../../sparql/graphStore.module.js';
import { OxigraphLocalRepository } from '../../sparql/oxigraphLocalRepository.js';

const WORKSPACE_IRI = 'http://acme.example/workspaces/test';
const LOAN_IRI = 'http://acme.example/ontology#Loan';
const HAS_BORROWER_IRI = 'http://acme.example/ontology#hasBorrower';
const HAS_CURRENCY_IRI = 'http://acme.example/ontology#hasCurrency';
const HAS_GUARANTOR_IRI = 'http://acme.example/ontology#hasGuarantor';
const PERSON_IRI = 'http://acme.example/ontology#Person';
const CURRENCY_IRI = 'http://acme.example/ontology#Currency';
const ORGANIZATION_IRI = 'http://acme.example/ontology#Organization';
const EUR_IRI = 'http://acme.example/ontology#EUR';
const LOAN_123_IRI = 'http://acme.example/ontology#loan123';
const ALICE_IRI = 'http://acme.example/ontology#alice';

let acmeOntology: string;

describe('DiagramService', () => {
  beforeAll(async () => {
    acmeOntology = await readFile(new URL('../../../fixtures/acme-sample.ttl', import.meta.url), 'utf-8');
  });

  let testingModule: TestingModule;
  let service: DiagramService;

  beforeEach(async () => {
    testingModule = await Test.createTestingModule({
      imports: [
        GraphStoreModule.forRootAsync({
          isGlobal: true,
          useFactory: async () => {
            const repository = new OxigraphLocalRepository();
            repository.loadTurtle(acmeOntology, WORKSPACE_IRI);
            return repository;
          }
        }),
        DiagramModule
      ]
    }).compile();

    service = testingModule.get(DiagramService);
    const entitiesService = testingModule.get(EntitiesService);
    expect(entitiesService).toBeDefined();
    // Sanity check wiring
    expect(service['entities']).toBeDefined();
  });

  afterEach(async () => {
    if (testingModule) {
      await testingModule.close();
    }
  });

  it('builds a radius-1 neighborhood from class restrictions', async () => {
    const diagram = await service.getDiagram(LOAN_IRI, 1, WORKSPACE_IRI);

    expect(diagram.center).toBe(LOAN_IRI);
    expect(diagram.radius).toBe(1);
    expect(diagram.truncated).toBe(false);

    const nodeIris = diagram.nodes.map((node) => node.iri);
    expect(nodeIris).toEqual(expect.arrayContaining([LOAN_IRI, PERSON_IRI, CURRENCY_IRI, ORGANIZATION_IRI]));

    const centerNode = diagram.nodes.find((node) => node.iri === LOAN_IRI);
    expect(centerNode?.isCenter).toBe(true);
    expect(centerNode?.label).toBe('Loan');

    const borrowerEdge = diagram.edges.find((edge) => edge.property === HAS_BORROWER_IRI);
    expect(borrowerEdge?.kind).toBe('some');
    const currencyEdge = diagram.edges.find((edge) => edge.property === HAS_CURRENCY_IRI);
    expect(currencyEdge?.kind).toBe('exact');
    expect(currencyEdge?.cardinality).toBe(1);
    const guarantorEdge = diagram.edges.find((edge) => edge.property === HAS_GUARANTOR_IRI);
    expect(guarantorEdge?.kind).toBe('max');
    expect(guarantorEdge?.cardinality).toBe(1);

    expect(new Set(diagram.edges.map((edge) => edge.id)).size).toBe(diagram.edges.length);
    expect(new Set(diagram.nodes.map((node) => node.id)).size).toBe(diagram.nodes.length);
  });

  it('includes parents and children and enriches boundary classes with effective fields', async () => {
    const diagram = await service.getDiagram(LOAN_IRI, 1, WORKSPACE_IRI);
    const byIri = new Map(diagram.nodes.map((n) => [n.iri, n]));
    const child = byIri.get('http://acme.example/ontology#JointLoan')!;
    const parent = byIri.get('http://acme.example/ontology#Account')!;
    const loan = byIri.get(LOAN_IRI)!;
    const subclass = 'http://www.w3.org/2000/01/rdf-schema#subClassOf';
    expect(loan.superclasses).toContain(parent.iri);
    expect(child.superclasses).toContain(loan.iri);
    expect(child.superclasses).not.toContain(parent.iri);
    expect(diagram.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: child.id, target: loan.id, kind: 'subClassOf', property: subclass }),
      expect.objectContaining({ source: loan.id, target: parent.id, kind: 'subClassOf', property: subclass }),
      expect.objectContaining({ source: loan.id, property: 'http://acme.example/ontology#hasOwner',
        kind: 'domainRange', inheritedFrom: parent.iri })
    ]));
    expect(child.attributes).toContainEqual(expect.objectContaining({
      label: 'account number', value: 'string', kind: 'exact', cardinality: 1, inheritedFrom: parent.iri
    }));
    expect(diagram.nodes.some((n) => n.iri.startsWith('urn:blank:'))).toBe(false);
  });

  it('previews the same distinct neighbors as opening boundary classes and individuals', async () => {
    const source = await service.getDiagram(LOAN_123_IRI, 1, WORKSPACE_IRI);
    for (const node of source.nodes) {
      const oneStep = await service.getDiagram(node.iri, 1, WORKSPACE_IRI);
      const { direct, inherited } = node.neighbors!;
      expect([...direct, ...inherited].sort()).toEqual(oneStep.nodes.filter(n => !n.isCenter).map(n => n.id).sort());
      const directIds = new Set(oneStep.edges.filter(e => !e.inheritedFrom)
        .map(e => e.source === node.id ? e.target : e.source).filter(id => id !== node.id));
      expect(new Set(direct)).toEqual(directIds);
    }
  });

  it('reads named individuals from an explicit OWL enumeration', async () => {
    await testingModule.get(GraphStoreService).update(`
      PREFIX : <http://acme.example/ontology#>
      PREFIX owl: <http://www.w3.org/2002/07/owl#>
      INSERT DATA { GRAPH {{workspace}} {
        :Choice a owl:Class ; owl:equivalentClass [ owl:oneOf (:Yes :No) ] .
      } }
    `, {}, WORKSPACE_IRI);
    const diagram = await service.getDiagram('http://acme.example/ontology#Choice', 1, WORKSPACE_IRI);
    expect(diagram.nodes.find((n) => n.isCenter)?.enumeration).toBe(true);
    expect(diagram.nodes.filter((n) => n.kind === 'individual').map((n) => n.label).sort()).toEqual(['No', 'Yes']);
    expect(diagram.edges.map((e) => e.kind)).toEqual(['instanceOf', 'instanceOf']);
    const yes = await service.getDiagram('http://acme.example/ontology#Yes', 1, WORKSPACE_IRI);
    expect(yes.nodes.some((n) => n.iri === diagram.center && n.enumeration)).toBe(true);
    expect(yes.edges).toContainEqual(expect.objectContaining({ kind: 'instanceOf' }));
  });

  it('distinguishes open classifiers from explicitly enumerated classes', async () => {
    await testingModule.get(GraphStoreService).update(`
      PREFIX : <http://acme.example/ontology#>
      PREFIX owl: <http://www.w3.org/2002/07/owl#>
      PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
      INSERT DATA { GRAPH {{workspace}} {
        :Status a owl:Class ; rdfs:subClassOf :Category .
        :Category rdfs:subClassOf <https://www.omg.org/spec/Commons/Classifiers/Classifier> .
        :Active a :Status .
      } }
    `, {}, WORKSPACE_IRI);
    const diagram = await service.getDiagram('http://acme.example/ontology#Status', 1, WORKSPACE_IRI);
    const classifier = diagram.nodes.find((n) => n.isCenter);
    expect(classifier?.classifier).toBe(true);
    expect(classifier?.enumeration).toBeUndefined();
  });

  it('includes incoming restriction edges for the selected class', async () => {
    const diagram = await service.getDiagram(CURRENCY_IRI, 1, WORKSPACE_IRI);

    const centerNode = diagram.nodes.find((node) => node.iri === CURRENCY_IRI);
    expect(centerNode?.isCenter).toBe(true);

    const loanNode = diagram.nodes.find((node) => node.iri === LOAN_IRI);
    expect(loanNode).toBeDefined();

    const incomingEdge = diagram.edges.find(
      (edge) =>
        edge.property === HAS_CURRENCY_IRI
        && edge.source === loanNode?.id
        && edge.target === centerNode?.id
    );

    expect(incomingEdge?.kind).toBe('exact');
    expect(incomingEdge?.cardinality).toBe(1);
  });

  it('shows the individuals of a class as instanceOf edges', async () => {
    const diagram = await service.getDiagram(CURRENCY_IRI, 1, WORKSPACE_IRI);

    const centerNode = diagram.nodes.find((node) => node.iri === CURRENCY_IRI);
    expect(centerNode?.kind).toBe('class');
    const eurNode = diagram.nodes.find((node) => node.iri === EUR_IRI);
    expect(eurNode?.kind).toBe('individual');
    expect(eurNode?.label).toBe('Euro');

    const instanceEdge = diagram.edges.find(
      (edge) => edge.kind === 'instanceOf' && edge.source === eurNode?.id && edge.target === centerNode?.id
    );
    expect(instanceEdge?.label).toBe('instance of');
  });

  it('centers on an individual with its types and property assertions', async () => {
    const diagram = await service.getDiagram(LOAN_123_IRI, 1, WORKSPACE_IRI);

    const byIri = new Map(diagram.nodes.map((node) => [node.iri, node]));
    expect(byIri.get(LOAN_123_IRI)?.isCenter).toBe(true);
    expect(byIri.get(LOAN_123_IRI)?.kind).toBe('individual');
    expect(byIri.get(LOAN_IRI)?.kind).toBe('class');
    expect(byIri.get(ALICE_IRI)?.kind).toBe('individual');
    expect(byIri.get(EUR_IRI)?.kind).toBe('individual');

    const borrower = diagram.edges.find((edge) => edge.property === HAS_BORROWER_IRI);
    expect(borrower).toMatchObject({
      kind: 'assertion',
      source: byIri.get(LOAN_123_IRI)?.id,
      target: byIri.get(ALICE_IRI)?.id,
      label: 'has borrower'
    });
    expect(diagram.edges.some(
      (edge) => edge.kind === 'instanceOf' && edge.target === byIri.get(LOAN_IRI)?.id
    )).toBe(true);
    // Literal-valued data properties are not drawn
    expect(diagram.nodes).toHaveLength(6);
  });

  it('caps edge count and signals truncation', async () => {
    await testingModule.close();
    const builder = Test.createTestingModule({
      imports: [
        GraphStoreModule.forRootAsync({
          isGlobal: true,
          useFactory: async () => {
            const repository = new OxigraphLocalRepository();
            repository.loadTurtle(acmeOntology, WORKSPACE_IRI);
            return repository;
          }
        }),
        DiagramModule
      ]
    });

    builder.overrideProvider(DIAGRAM_MAX_EDGES).useValue(1);
    testingModule = await builder.compile();

    service = testingModule.get(DiagramService);

    const diagram = await service.getDiagram(LOAN_IRI, 1, WORKSPACE_IRI);
    expect(diagram.truncated).toBe(true);
    expect(diagram.edges.length).toBe(1);
    expect(diagram.nodes.length).toBe(2);
    expect(diagram.nodes.find(n => n.isCenter)?.neighbors).toEqual({
      direct: [diagram.nodes.find(n => !n.isCenter)!.id], inherited: []
    });
  });

  it('includes preferred-language definitions on concepts and attributes, preferring skos:definition over rdfs:comment', async () => {
    await testingModule.get(GraphStoreService).update(`
      PREFIX : <http://acme.example/ontology#>
      PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
      PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
      INSERT DATA { GRAPH {{workspace}} {
        :Loan skos:definition "Money lent at interest."@en ;
              rdfs:comment "Fallback comment."@en ;
              skos:definition "Lån med ränta."@sv .
        :accountNumber skos:definition "Unique identifier of the account."@en .
      } }
    `, {}, WORKSPACE_IRI);
    const en = await service.getDiagram(LOAN_IRI, 1, WORKSPACE_IRI, 'en');
    const byIri = new Map(en.nodes.map(n => [n.iri, n]));
    expect(byIri.get(LOAN_IRI)?.definition).toBe('Money lent at interest.');
    expect(byIri.get('http://acme.example/ontology#Account')?.definition).toBe('Generic financial account.');
    expect(byIri.get(LOAN_IRI)?.attributes).toContainEqual(expect.objectContaining({
      property: 'http://acme.example/ontology#accountNumber',
      definition: 'Unique identifier of the account.'
    }));
    const sv = await service.getDiagram(LOAN_IRI, 1, WORKSPACE_IRI, 'sv');
    expect(sv.nodes.find(n => n.iri === LOAN_IRI)?.definition).toBe('Lån med ränta.');
  });
});
