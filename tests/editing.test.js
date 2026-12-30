import { test, expect, beforeAll, afterAll } from 'bun:test';
import { JSDOM, VirtualConsole } from 'jsdom';
import { renderAsync } from '../public/vendor/pele/lazy.js';
import {
  applyOperation, applyEdits, parseFlowchart, describeFlowchart, EditError,
  renameNode, setNodeShape, setEdgeLabel, addNode, addConnectedNode, connectNodes,
  deleteNode, deleteEdge, reverseEdge,
  locateInFlowchart, applyOperations,
} from '../public/editing/patch.js';
import { parseLabel, serializeLabel, encodeLabelText, plainLabel } from '../public/editing/label.js';

/* Mermaid's real parser checks every edited source and the edge ids it assigns. */
let mermaid, restore;
beforeAll(async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { virtualConsole: new VirtualConsole() });
  const keys = ['window', 'document', 'navigator', 'Element', 'SVGElement', 'DOMParser', 'XMLSerializer', 'getComputedStyle', 'MutationObserver'];
  const previous = Object.fromEntries(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  restore = () => { for (const key of keys) { if (previous[key]) Object.defineProperty(globalThis, key, previous[key]); else delete globalThis[key]; } dom.window.close(); };
  for (const key of keys) Object.defineProperty(globalThis, key, { value: key === 'window' ? dom.window : dom.window[key], configurable: true, writable: true });
  mermaid = (await import('mermaid')).default;
  mermaid.initialize({ startOnLoad: false });
});
afterAll(() => restore?.());

async function mermaidModel(source) {
  const diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
  return { edges: diagram.db.getEdges().map(e => e.id), vertices: diagram.db.getVertices() };
}

async function peleIds(source) {
  const { svg } = await renderAsync(source, { links: false, images: false });
  return {
    nodes: [...svg.matchAll(/class="pele-node[^"]*" data-id="([^"]+)"/g)].map(m => m[1].replaceAll('&amp;', '&')),
    edges: [...svg.matchAll(/class="pele-edge" data-id="([^"]+)"/g)].map(m => m[1].replaceAll('&amp;', '&')),
  };
}

/** Both engines accept the source and agree with the parser on ids. */
async function valid(source) {
  const model = parseFlowchart(source);
  expect(model.ok).toBe(true);
  const reference = await mermaidModel(source);
  expect(model.edges.map(e => e.id)).toEqual(reference.edges);
  const pele = await peleIds(source);
  const visible = model.edges.filter(e => e.statement.links[e.link].kind !== 'invisible').map(e => e.id);
  expect(pele.edges).toEqual(visible);
  expect(new Set(pele.nodes)).toEqual(new Set(model.nodes.keys()));
  return model;
}

const run = (source, operation) => applyOperation(source, operation).text;

test('edge and node ids match Mermaid and Pele across link syntaxes', async () => {
  await valid(`flowchart LR
  A[Start] -->|yes| B(Round)
  B --> C{Dec}
  C -.-> A
  subgraph S [Sub]
    D --- E
  end
  C ==> D
  A --> B
  A e1@--> B
  A e1@--> B
  X[(db)] <--> Y((c)) o--o Z>odd] x--x W{{hex}}
  P[/par/] --- Q[\\alt\\] ~~~ R[/tr\\] == thick ==> T[\\ta/]
  A:::cls --> B
  A -- "quoted - label" --> B
  A -- e-mail --> B
  A -. dotted .-> B
  A -->|"q|uoted"| B
  F & G --> H & I
  J&K --> L`);
  await valid('graph TD; A-->B; B-- text -->C;');
});

test('rename keeps label style, escapes special characters and targets the visible definition', async () => {
  expect(run('flowchart TD\n  A --> B', { type: 'renameNode', id: 'A', label: 'Start' })).toBe('flowchart TD\n  A[Start] --> B');
  expect(run('flowchart TD\n  A(Old) --> B', { type: 'renameNode', id: 'A', label: 'New' })).toBe('flowchart TD\n  A(New) --> B');
  expect(run('flowchart TD\n  A["Old"] --> B', { type: 'renameNode', id: 'A', label: 'New' })).toBe('flowchart TD\n  A["New"] --> B');
  expect(run('flowchart TD\n  A["`**Old**`"] --> B', { type: 'renameNode', id: 'A', label: '**New** *x*' })).toBe('flowchart TD\n  A["`**New** *x*`"] --> B');
  expect(run('flowchart TD\n  A[Old] --> B', { type: 'renameNode', id: 'A', label: 'f(x) [1]' })).toBe('flowchart TD\n  A["f(x) [1]"] --> B');
  expect(run('flowchart TD\n  A[Old] --> B', { type: 'renameNode', id: 'A', label: 'Say "hi"' })).toBe('flowchart TD\n  A["Say #quot;hi#quot;"] --> B');
  // Defined twice: Mermaid shows the last definition, so that one changes.
  const twice = 'flowchart TD\n  A[First] --> B\n  A[Second]';
  const renamed = run(twice, { type: 'renameNode', id: 'A', label: 'Third' });
  expect(renamed).toBe('flowchart TD\n  A[First] --> B\n  A[Third]');
  expect((await mermaidModel(renamed)).vertices.get('A').text).toBe('Third');
  expect(describeFlowchart(renamed).nodes.A.label).toBe('Third');
  expect(describeFlowchart('flowchart TD\n  A["Say #quot;hi#quot;"]').nodes.A.label).toBe('Say "hi"');
  for (const source of [renamed, run('flowchart TD\n  A[Old] --> B', { type: 'renameNode', id: 'A', label: 'Say "hi"' })]) await valid(source);
  expect(() => renameNode('flowchart TD\n  A --> B', 'A', '  ')).toThrow(EditError);
  expect(() => renameNode('flowchart TD\n  A@{ shape: rect } --> B', 'A', 'x')).toThrow('metadata-node');
});

test('edits preserve comments, directives, frontmatter and untouched formatting', async () => {
  const source = `---
title: Demo
---
%%{init: {"flowchart": {"curve": "linear"}}}%%
%% intro comment
flowchart LR
    %% inside comment
    A[Alpha]   -->   B[Beta]
    %% note
    B --> C
`;
  const result = applyOperation(source, { type: 'renameNode', id: 'B', label: 'Gamma' });
  expect(result.edits).toHaveLength(1);
  expect(result.text).toBe(source.replace('B[Beta]', 'B[Gamma]'));
  const deleted = run(source, { type: 'deleteNode', id: 'C' });
  expect(deleted).toBe(source.replace('    B --> C\n', ''));
  await valid(result.text); await valid(deleted);
});

test('shape changes replace only delimiters', async () => {
  expect(run('flowchart TD\n  A[Text] --> B', { type: 'setNodeShape', id: 'A', shape: 'circle' })).toBe('flowchart TD\n  A((Text)) --> B');
  expect(run('flowchart TD\n  A --> B', { type: 'setNodeShape', id: 'B', shape: 'diamond' })).toBe('flowchart TD\n  A --> B{B}');
  expect(run('flowchart TD\n  A["q"] --> B', { type: 'setNodeShape', id: 'A', shape: 'subroutine' })).toBe('flowchart TD\n  A[["q"]] --> B');
  expect(run('flowchart TD\n  A[a/b] --> B', { type: 'setNodeShape', id: 'A', shape: 'parallelogram' })).toBe('flowchart TD\n  A[/"a/b"/] --> B');
  for (const shape of ['rect', 'rounded', 'stadium', 'subroutine', 'cylinder', 'circle', 'double-circle', 'diamond', 'hexagon', 'parallelogram', 'parallelogram-alt', 'trapezoid', 'trapezoid-alt', 'asymmetric']) {
    const out = run('flowchart TD\n  A[Label] --> B', { type: 'setNodeShape', id: 'A', shape });
    expect(describeFlowchart(out).nodes.A.shape).toBe(shape);
    await valid(out);
  }
  expect(() => setNodeShape('flowchart TD\n  A', 'A', 'blob')).toThrow('unknown-shape');
});

test('edge labels are added, changed and removed in pipe and inline forms', async () => {
  const cases = [
    ['flowchart TD\n  A --> B', 'yes', 'flowchart TD\n  A -->|yes| B'],
    ['flowchart TD\n  A -->|no| B', 'yes', 'flowchart TD\n  A -->|yes| B'],
    ['flowchart TD\n  A -->|no| B', '', 'flowchart TD\n  A --> B'],
    ['flowchart TD\n  A --> |no| B', '', 'flowchart TD\n  A --> B'],
    ['flowchart TD\n  A -- no --> B', 'yes', 'flowchart TD\n  A -- yes --> B'],
    ['flowchart TD\n  A -- no --> B', 'e-mail', 'flowchart TD\n  A -- "e-mail" --> B'],
    ['flowchart TD\n  A -- no --> B', '', 'flowchart TD\n  A --> B'],
    ['flowchart TD\n  A -. no .-> B', '', 'flowchart TD\n  A -.-> B'],
    ['flowchart TD\n  A == no ==> B', '', 'flowchart TD\n  A ==> B'],
    ['flowchart TD\n  A <-- no --> B', '', 'flowchart TD\n  A <--> B'],
    ['flowchart TD\n  A --> B', 'a | b', 'flowchart TD\n  A -->|"a | b"| B'],
    ['flowchart TD\n  A -->|"`**x**`"| B', '*y*', 'flowchart TD\n  A -->|"`*y*`"| B'],
    ['flowchart TD\n  A e1@--> B', 'id', 'flowchart TD\n  A e1@-->|id| B'],
  ];
  for (const [source, label, expected] of cases) {
    const id = parseFlowchart(source).edges[0].id;
    const out = run(source, { type: 'setEdgeLabel', id, label });
    expect(out).toBe(expected);
    await valid(out);
  }
  expect(describeFlowchart('flowchart TD\n  A -- "x" --> B').edges.L_A_B_0.label).toBe('x');
});

test('new nodes join the selected node block, with fresh ids and shifted linkStyle', async () => {
  const source = `flowchart TD
  A --> B
  subgraph S
    C --> D
  end
  B --> C
  linkStyle 2 stroke:red`;
  const out = run(source, { type: 'addConnectedNode', from: 'C', label: 'New node' });
  expect(out).toBe(`flowchart TD
  A --> B
  subgraph S
    C --> D
    C --> N1[New node]
  end
  B --> C
  linkStyle 3 stroke:red`);
  await valid(out);
  const second = applyOperation(out, { type: 'addConnectedNode', from: 'A', label: 'Other' });
  expect(second.selection).toEqual({ kind: 'node', id: 'N2' });
  expect(second.text).toContain('  A --> B\n  A --> N2[Other]\n');
  expect(second.text).toContain('linkStyle 4 stroke:red');
  await valid(second.text);
  const lone = run('flowchart TD\n  A', { type: 'addNode', label: 'Hi (there)' });
  expect(lone).toBe('flowchart TD\n  A\n  N1["Hi (there)"]');
  await valid(lone);
});

test('connect keeps edges in a shared subgraph and otherwise appends at the root', async () => {
  const source = `flowchart LR
  subgraph S
    A
    B
  end
  subgraph T
    C
  end
`;
  const same = applyOperation(source, { type: 'connectNodes', from: 'A', to: 'B' });
  expect(same.text).toContain('    B\n    A --> B\n  end');
  expect(same.selection).toEqual({ kind: 'edge', index: 0 });
  const across = run(source, { type: 'connectNodes', from: 'B', to: 'C' });
  expect(across).toBe(source.trimEnd() + '\n  B --> C\n');
  for (const out of [same.text, across]) await valid(out);
  // Subgraph membership does not change when edges are added at the root.
  const subgraphs = (await mermaid.mermaidAPI.getDiagramFromText(across)).db.getSubGraphs();
  expect(subgraphs.find(s => s.id === 'S').nodes.sort()).toEqual(['A', 'B']);
});

test('deleting a node removes its edges and references but keeps neighbours', async () => {
  const source = `flowchart LR
  A[Start] --> X[Middle] --> B[End]
  X --> C
  C --> A
  D & X --> E
  class A,X important
  style X fill:#f00
  click X callback
  linkStyle 0,3,5 stroke:red`;
  const out = run(source, { type: 'deleteNode', id: 'X' });
  expect(out).toBe(`flowchart LR
  A[Start]
  B[End]
  C --> A
  D --> E
  class A important
  linkStyle 0 stroke:red`);
  await valid(out);
  expect(run('flowchart TD\n  A --> X\n  A --> B', { type: 'deleteNode', id: 'X' })).toBe('flowchart TD\n  A --> B');
  expect(run('flowchart TD\n  X --> A', { type: 'deleteNode', id: 'X' })).toBe('flowchart TD\n  A');
  expect(run('flowchart TD; X-->A; A-->B;', { type: 'deleteNode', id: 'X' })).toBe('flowchart TD; A-->B;');
  expect(run('flowchart TD\n  A --> B\n  X', { type: 'deleteNode', id: 'X' })).toBe('flowchart TD\n  A --> B');
});

test('deleting and reversing edges preserves other edges and their order', async () => {
  expect(run('flowchart TD\n  A --> B', { type: 'deleteEdge', id: 'L_A_B_0' })).toBe('flowchart TD\n  A\n  B');
  expect(run('flowchart TD\n  A[a] --> B --> C\n  B --> D', { type: 'deleteEdge', id: 'L_A_B_0' })).toBe('flowchart TD\n  A[a]\n  B --> C\n  B --> D');
  expect(run('flowchart TD\n  A --> B --> C\n  linkStyle 1 stroke:red', { type: 'deleteEdge', id: 'L_A_B_0' })).toBe('flowchart TD\n  A\n  B --> C\n  linkStyle 0 stroke:red');
  expect(run('flowchart TD\n  A & B --> C', { type: 'deleteEdge', id: 'L_A_C_0' })).toBe('flowchart TD\n  B --> C\n  A');
  expect(run('flowchart TD\n  C --> A & B\n  A --> B', { type: 'deleteEdge', id: 'L_C_A_0' })).toBe('flowchart TD\n  C --> B\n  A --> B');
  expect(() => deleteEdge('flowchart TD\n  A & B --> C & D', 'L_A_C_0')).toThrow('multi-node-edge');

  expect(run('flowchart TD\n  A[a] -->|yes| B', { type: 'reverseEdge', id: 'L_A_B_0' })).toBe('flowchart TD\n  B -->|yes| A[a]');
  const chain = applyOperation('flowchart TD\n  A --> B[b] --> C --> D\n  linkStyle 1 stroke:red', { type: 'reverseEdge', id: 'L_B_C_0' });
  expect(chain.text).toBe('flowchart TD\n  A --> B[b]\n  C --> B\n  C --> D\n  linkStyle 1 stroke:red');
  const first = run('flowchart TD\n  A[a] --> B --> C', { type: 'reverseEdge', id: 'L_A_B_0' });
  expect(first).toBe('flowchart TD\n  B --> A[a]\n  B --> C');
  for (const out of [chain.text, first]) {
    const model = await valid(out);
    expect(model.edges[chain.selection.index]?.from ?? model.edges[0].from).toBeDefined();
  }
  expect(parseFlowchart(chain.text).edges[chain.selection.index].id).toBe('L_C_B_0');
});

test('Windows line endings are preserved', async () => {
  const source = 'flowchart TD\r\n  A --> X\r\n  X --> B\r\n  C';
  expect(run(source, { type: 'deleteNode', id: 'X' })).toBe('flowchart TD\r\n  A\r\n  B\r\n  C');
  expect(run(source, { type: 'deleteNode', id: 'C' })).toBe('flowchart TD\r\n  A --> X\r\n  X --> B');
  expect(run(source, { type: 'addConnectedNode', from: 'A', label: 'N' })).toBe('flowchart TD\r\n  A --> X\r\n  A --> N1[N]\r\n  X --> B\r\n  C');
  expect(run(source, { type: 'connectNodes', from: 'C', to: 'A' })).toBe(source + '\r\n  C --> A');
  expect(run(source, { type: 'renameNode', id: 'X', label: 'x' })).toBe(source.replace('A --> X', 'A --> X[x]'));
});

test('edge types change only the operator, in pipe and inline forms', async () => {
  const source = 'flowchart LR\n  A -->|x| B\n  A -- y --> C\n  A <--> D\n  A e1@--> E';
  const expected = {
    open: ['A ---|x| B', 'A -- y --- C', 'A --- D', 'A e1@--- E'],
    dotted: ['A -.->|x| B', 'A -. y .-> C', 'A <-.-> D', 'A e1@-.-> E'],
    thick: ['A ==>|x| B', 'A == y ==> C', 'A <==> D', 'A e1@==> E'],
    circle: ['A --o|x| B', 'A -- y --o C', 'A o--o D', 'A e1@--o E'],
    cross: ['A --x|x| B', 'A -- y --x C', 'A x--x D', 'A e1@--x E'],
  };
  const ids = ['L_A_B_0', 'L_A_C_0', 'L_A_D_0', 'e1'];
  for (const [type, lines] of Object.entries(expected)) {
    let out = source;
    for (const id of ids) out = run(out, { type: 'setEdgeType', id, edgeType: type });
    expect(out.split('\n').slice(1).map(line => line.trim())).toEqual(lines);
    const model = await valid(out);
    expect(Object.values(describeFlowchart(out).edges).every(edge => edge.type === type)).toBe(true);
    expect(model.edges.map(e => e.id)).toEqual(ids);
  }
  expect(applyOperation(source, { type: 'setEdgeType', id: 'L_A_B_0', edgeType: 'arrow' }).edits).toEqual([]);
  expect(() => applyOperation(source, { type: 'setEdgeType', id: 'L_A_B_0', edgeType: 'wavy' })).toThrow('unknown-edge-type');
});

test('direction and node colours are single, reversible statements', async () => {
  expect(run('flowchart LR\n  A --> B', { type: 'setDirection', direction: 'TB' })).toBe('flowchart TB\n  A --> B');
  expect(run('graph TD;A-->B', { type: 'setDirection', direction: 'RL' })).toBe('graph RL;A-->B');
  expect(run('%% c\nflowchart\n  A', { type: 'setDirection', direction: 'BT' })).toBe('%% c\nflowchart BT\n  A');
  expect(applyOperation('graph TD\n A', { type: 'setDirection', direction: 'TB' }).edits).toEqual([]);
  expect(describeFlowchart('graph TD\n A').direction).toBe('TB');
  const source = 'flowchart LR\n  A --> B\n';
  const blue = run(source, { type: 'setNodeStyle', id: 'A', style: 'fill:#dbeafe,stroke:#2563eb,color:#1e3a8a' });
  expect(blue).toBe('flowchart LR\n  A --> B\n  style A fill:#dbeafe,stroke:#2563eb,color:#1e3a8a\n');
  expect(describeFlowchart(blue).nodes.A.style).toBe('fill:#dbeafe,stroke:#2563eb,color:#1e3a8a');
  const red = run(blue, { type: 'setNodeStyle', id: 'A', style: 'fill:#fee2e2' });
  expect(red).toBe(blue.replace('fill:#dbeafe,stroke:#2563eb,color:#1e3a8a', 'fill:#fee2e2'));
  expect(run(red, { type: 'setNodeStyle', id: 'A', style: null })).toBe(source);
  for (const out of [blue, red]) await valid(out);
  expect(() => applyOperation(source, { type: 'setNodeStyle', id: 'A', style: 'fill:#fff\n  click A x' })).toThrow('invalid-style');
});

test('parents and siblings keep subgraph membership unchanged', async () => {
  const source = `flowchart LR
  subgraph S
    B --> C
  end
  subgraph T
    D
  end
  B --> D`;
  const parent = applyOperation(source, { type: 'addParentNode', to: 'C', label: 'Before' });
  expect(parent.text).toContain('    B --> C\n    N1[Before] --> C\n  end');
  const sibling = applyOperation(source, { type: 'addSiblingNode', of: 'C', label: 'Next' });
  expect(sibling.text).toContain('    B --> C\n    B --> N1[Next]\n  end');
  // B lives in S: citing it inside T would move it there, so the edge goes to the root.
  const across = run(source, { type: 'addSiblingNode', of: 'D', label: 'Other' });
  expect(across).toBe(source.replace('    D\n', '    D\n    N1[Other]\n') + '\n  B --> N1');
  const lone = run('flowchart LR\n  X', { type: 'addSiblingNode', of: 'X', label: 'Y' });
  expect(lone).toBe('flowchart LR\n  X\n  N1[Y]');
  for (const out of [parent.text, sibling.text, across, lone]) await valid(out);
  const membership = async text => Object.fromEntries((await mermaid.mermaidAPI.getDiagramFromText(text)).db.getSubGraphs().map(s => [s.id, [...s.nodes].sort()]));
  expect(await membership(across)).toEqual({ S: ['B', 'C'], T: ['D', 'N1'] });
  expect(await membership(sibling.text)).toEqual({ S: ['B', 'C', 'N1'], T: ['D'] });
});

test('source ranges and cursor lookup link the editor to the preview', () => {
  const source = 'flowchart LR\n  A[Start] -->|go| B\n  B --> C\n  style C fill:#fff';
  const info = describeFlowchart(source);
  expect(source.slice(info.nodes.A.range.start, info.nodes.A.range.end)).toBe('A[Start]');
  expect(source.slice(info.edges.L_A_B_0.range.start, info.edges.L_A_B_0.range.end)).toBe('A[Start] -->|go| B');
  expect(info.nodes.B.incoming).toEqual(['A']);
  expect(info.nodes.B.outgoing).toEqual(['C']);
  expect(locateInFlowchart(source, source.indexOf('Start'))).toEqual({ kind: 'node', id: 'A' });
  expect(locateInFlowchart(source, source.indexOf('go'))).toEqual({ kind: 'edge', id: 'L_A_B_0' });
  expect(locateInFlowchart(source, source.indexOf('B --> C') + 3)).toEqual({ kind: 'edge', id: 'L_B_C_0' });
  expect(locateInFlowchart(source, source.indexOf('style'))).toEqual({ kind: 'node', id: 'C' });
  expect(locateInFlowchart(source, 3)).toBeNull();
  expect(locateInFlowchart('pie\n "a": 1', 2)).toBeNull();
});

test('other diagrams and unknown syntax stay read-only', () => {
  expect(describeFlowchart('sequenceDiagram\n  A->>B: hi')).toMatchObject({ editable: false, reason: 'not-flowchart', diagram: 'sequenceDiagram' });
  expect(describeFlowchart('flowchart TD\n  A [spaced]')).toMatchObject({ editable: false, reason: 'unsupported-syntax', line: 2 });
  expect(describeFlowchart('flowchart TD\n  A --> B %% note')).toMatchObject({ editable: false, reason: 'unsupported-syntax', line: 2 });
  expect(describeFlowchart('flowchart TD\n  subgraph S; A; end')).toMatchObject({ editable: false, reason: 'unsupported-syntax' });
  expect(() => renameNode('pie\n  "a": 1', 'a', 'b')).toThrow('not-flowchart');
  expect(() => applyOperation('flowchart TD\n A', { type: 'explode' })).toThrow('unknown-operation');
  expect(() => applyEdits('abc', [{ start: 0, end: 2, text: '' }, { start: 1, end: 3, text: '' }])).toThrow('overlapping-edits');
  expect(() => deleteNode('flowchart TD\n  A', 'Z')).toThrow('node-not-found');
});

test('module stays host independent', async () => {
  for (const file of ['flowchart.js', 'patch.js']) {
    const source = (await Bun.file(new URL(`../public/editing/${file}`, import.meta.url)).text())
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(source).not.toMatch(/\b(?:document|window|acquireVsCodeApi|Bun|require)\b|from ['"](?!\.\/)/);
  }
});

test('labels show real lines and Markdown and are written in a form both engines read', async () => {
  const label = source => describeFlowchart(source).nodes.A.label;
  expect(label('flowchart TD\n  A["one<br/>two<BR>three"]')).toBe('one\ntwo\nthree');
  expect(label('flowchart TD\n  A["`**one**\n     two`"]')).toBe('**one**\ntwo');
  expect(label('flowchart TD\n  A["run <code>npm i</code>"]')).toBe('run `npm i`');
  const rename = (source, value) => run(source, { type: 'renameNode', id: 'A', label: value });
  const cases = [
    ['A[Old]', 'one\ntwo', 'A[one<br>two]'],
    ['A[Old]', '  one \n\n two\n\n', 'A[one<br><br>two]'],
    ['A[Old]', 'a **b** c', 'A["`a **b** c`"]'],
    ['A[Old]', '**a\nb**', 'A["`**a**<br>**b**`"]'],
    ['A[Old]', 'run `npm i`', 'A["run <code>npm i</code>"]'],
    ['A[Old]', '**b** `c`', 'A["`**b** <code>c</code>`"]'],
    ['A[Old]', 'snake_case_name 2 * 3', 'A[snake_case_name 2 * 3]'],
    ['A["`**x**\n     y`"]', '**x**\nz', 'A["`**x**\n     z`"]'],
    ['A[Old]', '- **a**\n- b', 'A["`-\u2002**a**<br>-\u2002b`"]'],
    ['A[Old]', '- a\n- b', 'A[- a<br>- b]'],
    ['A["`**x**`"]', 'plain', 'A["`plain`"]'],
  ];
  for (const [before, value, after] of cases) {
    const out = rename(`flowchart TD\n  ${before} --> B`, value);
    expect(out).toBe(`flowchart TD\n  ${after} --> B`);
    await valid(out);
    expect(label(out)).toBe(value.replace('**a\nb**', '**a**\n**b**').replace('  one \n\n two\n\n', 'one\n\ntwo'));
  }
  for (const [before, value, after] of [
    ['A --> B', 'one\n**two**', 'A -->|"`one<br>**two**`"| B'],
    ['A -- x --> B', 'one\ntwo', 'A -- one<br>two --> B'],
    ['A -->|x| B', 'run `y`', 'A -->|run <code>y</code>| B'],
  ]) {
    const out = run(`flowchart TD\n  ${before}`, { type: 'setEdgeLabel', id: 'L_A_B_0', label: value });
    expect(out).toBe(`flowchart TD\n  ${after}`);
    await valid(out);
  }
});

test('formatted runs survive the round trip through Markdown', () => {
  const run = (text, style = '') => ({ text, bold: style.includes('b'), italic: style.includes('i'), code: style.includes('c') });
  expect(parseLabel('**a *b*** `c` _d_ __e__')).toEqual([[run('a ', 'b'), run('b', 'bi'), run(' '), run('c', 'c'), run(' '), run('d', 'i'), run(' '), run('e', 'b')]]);
  expect(parseLabel('2 * 3 * 4 and **open')).toEqual([[run('2 * 3 * 4 and **open')]]);
  expect(serializeLabel([[run('a ', 'b'), run('b')]])).toBe('**a** b');
  expect(serializeLabel([[run('a', 'b')], [run('b', 'b')]])).toBe('**a**\n**b**');
  expect(encodeLabelText('***x***')).toEqual({ text: '***x***', markdown: true });
  expect(plainLabel('**a**\n`b` c')).toBe('a b c');
  // Every sequence of three styled words reads back as it was written.
  const styles = ['', 'b', 'i', 'bi', 'c'];
  for (const x of styles) for (const y of styles) for (const z of styles) for (const gap of [' ', '']) {
    if (!gap && (x === y || y === z)) continue;
    const runs = [run('one', x), ...(gap ? [run(gap)] : []), run('two', y), ...(gap ? [run(gap)] : []), run('three', z)];
    const text = serializeLabel([runs]);
    // Mid-word overlaps cannot be nested in Markdown: bold wins there.
    if (!gap && /bi,(b|i)|(b|i),bi/.test([x, y, z].join())) { expect(text).not.toMatch(/\*{4}/); continue; }
    const letters = line => line.flatMap(r => [...r.text].filter(c => c !== ' ').map(c => `${c}${r.bold ? 'b' : ''}${r.italic ? 'i' : ''}${r.code ? 'c' : ''}`));
    expect([text, letters(parseLabel(text)[0])]).toEqual([text, letters(runs)]);
  }
});

test('nodes are inserted on edges and duplicated with their look', async () => {
  const insert = source => run(source, { type: 'insertNodeOnEdge', id: 'L_A_B_0', label: 'Mid' });
  expect(insert('flowchart TD\n  A -->|x| B[End] --> C')).toBe('flowchart TD\n  A -->|x| N1[Mid] --> B[End] --> C');
  expect(insert('flowchart TD\n  A -.-> B')).toBe('flowchart TD\n  A -.-> N1[Mid] -.-> B');
  const linked = insert('flowchart TD\n  A --> B --> C\n  linkStyle 0,1 stroke:red');
  expect(linked).toBe('flowchart TD\n  A --> N1[Mid] --> B --> C\n  linkStyle 0,2 stroke:red');
  expect(() => insert('flowchart TD\n  A & D --> B')).toThrow('multi-node-edge');
  const source = 'flowchart TD\n  R --> A{"Same?"}:::hot\n  classDef hot fill:#f00\n  style A stroke:#000';
  const copy = applyOperation(source, { type: 'duplicateNode', id: 'A' });
  expect(copy.text).toBe('flowchart TD\n  R --> A{"Same?"}:::hot\n  R --> N1{"Same?"}:::hot\n  classDef hot fill:#f00\n  style A stroke:#000\n  style N1 stroke:#000');
  expect(copy.selection).toEqual({ kind: 'node', id: 'N1' });
  expect(run('flowchart TD\n  A', { type: 'duplicateNode', id: 'A' })).toBe('flowchart TD\n  A\n  N1[A]');
  const across = run('flowchart TD\n  subgraph S\n    A(x)\n  end\n  R --> A\n  style A fill:#fff', { type: 'duplicateNode', id: 'A' });
  for (const out of [linked, copy.text, across]) await valid(out);
  expect((await mermaidModel(across)).vertices.has('N1')).toBe(true);
});

test('several operations become one minimal edit', async () => {
  const source = 'flowchart TD\n  %% keep\n  A --> B --> C\n  C --> D';
  const result = applyOperations(source, [{ type: 'deleteNode', id: 'B' }, { type: 'deleteNode', id: 'C' }]);
  expect(result.edits).toHaveLength(1);
  expect(applyEdits(source, result.edits)).toBe(result.text);
  expect(result.text.startsWith('flowchart TD\n  %% keep\n')).toBe(true);
  expect([...(await valid(result.text)).nodes.keys()].sort()).toEqual(['A', 'D']);
  expect(applyOperations(source, []).edits).toEqual([]);
});
