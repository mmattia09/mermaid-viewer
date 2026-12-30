/* Operazioni di editing tradotte in patch testuali minime.
 *
 * Ogni operazione riceve il sorgente e restituisce `{ edits, selection }`:
 * `edits` è un elenco di sostituzioni `{ start, end, text }` riferite al testo
 * originale, senza sovrapposizioni. Si tocca solo l'istruzione interessata
 * (più eventuali `class`, `style`, `click` e `linkStyle` che la citano):
 * commenti, direttive, frontmatter e formattazione del resto non cambiano mai.
 *
 * Il modulo è puro e indipendente dall'host: lo usano l'app nel browser, la
 * webview di VS Code e può usarlo qualunque altro editor.
 */

import { encodeLabelText, normalizeLabelText } from './label.js';
import { EditError, SHAPES, parseFlowchart, nodeDefinition, nodeStyle, normalizeDirection, edgeType } from './flowchart.js';

export { EditError, SHAPES, parseFlowchart, describeFlowchart, locateInFlowchart, isValidNodeId } from './flowchart.js';

/** Tipi di arco offerti: operatore semplice e forma con etichetta in linea. */
export const EDGE_TYPES = {
  arrow: { op: '-->', open: '--', close: '-->' },
  open: { op: '---', open: '--', close: '---' },
  dotted: { op: '-.->', open: '-.', close: '.->' },
  thick: { op: '==>', open: '==', close: '==>' },
  circle: { op: '--o', open: '--', close: '--o' },
  cross: { op: '--x', open: '--', close: '--x' },
};

export const DIRECTIONS = ['TB', 'LR', 'BT', 'RL'];

/** Applica le sostituzioni dall'ultima alla prima. */
export function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  for (let k = 1; k < sorted.length; k++) {
    if (sorted[k].end > sorted[k - 1].start) throw new EditError('overlapping-edits');
  }
  let out = text;
  for (const { start, end, text: value } of sorted) out = out.slice(0, start) + value + out.slice(end);
  return out;
}

/** Esegue un'operazione descritta da un oggetto serializzabile. */
export function applyOperation(text, operation) {
  const handler = OPERATIONS[operation?.type];
  if (!handler) throw new EditError('unknown-operation');
  const result = handler(text, operation);
  return { ...result, text: applyEdits(text, result.edits) };
}

/**
 * Più operazioni in un solo passo (es. colorare i nodi selezionati). Il
 * risultato è un'unica sostituzione che copre solo il tratto cambiato, così
 * l'host la applica e la annulla in una volta.
 */
export function applyOperations(text, operations) {
  let next = text, selection = null;
  for (const operation of operations) ({ text: next, selection } = applyOperation(next, operation));
  if (next === text) return { edits: [], selection, text };
  const limit = Math.min(text.length, next.length);
  let start = 0, tail = 0;
  while (start < limit && text[start] === next[start]) start++;
  while (tail < limit - start && text[text.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return { edits: [{ start, end: text.length - tail, text: next.slice(start, next.length - tail) }], selection, text: next };
}

const OPERATIONS = {
  renameNode: (text, { id, label }) => renameNode(text, id, label),
  setEdgeLabel: (text, { id, label }) => setEdgeLabel(text, id, label),
  addNode: (text, { label }) => addNode(text, label),
  addConnectedNode: (text, { from, label }) => addConnectedNode(text, from, label),
  deleteNode: (text, { id }) => deleteNode(text, id),
  setNodeShape: (text, { id, shape }) => setNodeShape(text, id, shape),
  connectNodes: (text, { from, to }) => connectNodes(text, from, to),
  deleteEdge: (text, { id }) => deleteEdge(text, id),
  reverseEdge: (text, { id }) => reverseEdge(text, id),
  addParentNode: (text, { to, label }) => addParentNode(text, to, label),
  addSiblingNode: (text, { of, label }) => addSiblingNode(text, of, label),
  duplicateNode: (text, { id }) => duplicateNode(text, id),
  insertNodeOnEdge: (text, { id, label }) => insertNodeOnEdge(text, id, label),
  setEdgeType: (text, { id, edgeType: kind }) => setEdgeType(text, id, kind),
  setDirection: (text, { direction }) => setDirection(text, direction),
  setNodeStyle: (text, { id, style }) => setNodeStyle(text, id, style),
};

/* ------------------------------------------------------------- utilità */

function load(text) {
  const model = parseFlowchart(text);
  if (!model.ok) throw new EditError(model.reason, { line: model.line, diagram: model.diagram });
  return model;
}

function requireNode(model, id) {
  const node = model.nodes.get(id);
  if (!node) throw new EditError('node-not-found', { id });
  return node;
}

function requireEdge(model, id) {
  const edge = model.edges.find(e => e.id === id);
  if (!edge) throw new EditError('edge-not-found', { id });
  return edge;
}

const cleanLabel = normalizeLabelText;
const quote = value => `"${value.replaceAll('"', '#quot;')}"`;

/** Le etichette scritte su più righe nel sorgente restano su più righe. */
function encodeText(text, value, range) {
  const wrapped = range && /\r?\n[ \t]*/.exec(text.slice(range.contentStart, range.contentEnd));
  return encodeLabelText(value, { markdown: range?.markdown, ...(wrapped && { lineBreak: wrapped[0] }) });
}

/** Label di nodo nella forma più vicina all'originale che resti valida. */
function encodeNodeLabel(label, def, source = '') {
  const { text: value, markdown } = encodeText(source, label, def);
  if (markdown) return quote(`\`${value}\``);
  if (def?.quoted || /["[\](){}|\/\\\n]/.test(value)) return quote(value);
  return value;
}

/** Label di arco: tra barre verticali oppure in linea (`-- testo -->`). */
function encodeEdgeLabel(content, label, kind, source = '') {
  const { text: value, markdown } = encodeText(source, content, label);
  if (markdown) return quote(`\`${value}\``);
  const forbidden = label?.form === 'inline' ? { normal: '-', thick: '=', dotted: '.' }[kind] ?? '' : '';
  if (label?.quoted || /["[\](){}|\n]/.test(value) || (forbidden && value.includes(forbidden))) return quote(value);
  return value;
}

/** Fine della riga, prima di un eventuale `\r\n`. */
const lineEnd = (text, p) => {
  const e = text.indexOf('\n', p);
  if (e === -1) return text.length;
  return text[e - 1] === '\r' ? e - 1 : e;
};
/** Le righe nuove usano lo stesso fine riga del file. */
const newline = text => (text.includes('\r\n') ? '\r\n' : '\n');
const indentOf = (text, stmt) => /^[ \t]*/.exec(text.slice(stmt.lineStart))[0];

function bodyIndent(model) {
  const first = model.statements.find(s => !s.parent);
  if (first) return indentOf(model.text, first);
  return '    ';
}

/** Rimuove un'istruzione: l'intera riga se è sola, altrimenti solo il suo testo. */
function removeStatement(text, stmt) {
  const stop = stmt.separatorEnd ?? stmt.end;
  const eol = lineEnd(text, stop);
  const before = text.slice(stmt.lineStart, stmt.start);
  const after = text.slice(stop, eol);
  if (/^[ \t]*$/.test(before) && /^[ \t\r]*$/.test(after)) {
    if (eol < text.length) return { start: stmt.lineStart, end: text.indexOf('\n', eol) + 1, text: '' };
    // Ultima riga senza a capo finale: si toglie l'a capo che la precede.
    const start = Math.max(0, stmt.lineStart - (text[stmt.lineStart - 2] === '\r' ? 2 : 1));
    return { start, end: eol, text: '' };
  }
  let end = stop;
  while (end < eol && (text[end] === ' ' || text[end] === '\t')) end++;
  return { start: stmt.start, end, text: '' };
}

function replaceStatement(text, stmt, replacement) {
  if (replacement === null) return removeStatement(text, stmt);
  if (replacement === text.slice(stmt.start, stmt.end)) return null;
  return { start: stmt.start, end: stmt.end, text: replacement };
}

/** Un nodo isolato va conservato se definisce qualcosa o se non compare altrove. */
function isNeeded(model, ref, removedIds) {
  if (ref.def || ref.metadata || ref.className) return true;
  if (removedIds.has(ref.id)) return false;
  return !model.nodes.get(ref.id).refs.some(other => other.statement !== ref.statement);
}

/**
 * Riscrive una catena tenendo i nodi per cui `keepNode` è vero e gli archi per
 * cui `dropLink` è falso. I pezzi rimasti restano nel testo originale e,
 * quando la catena si spezza, vanno su righe separate con lo stesso rientro.
 */
function rewriteChain(model, stmt, { keepNode = () => true, dropLink = () => false, removedIds = new Set(), detached = [] }) {
  const { text } = model;
  const groups = stmt.groups.map(group => ({ group, nodes: group.nodes.filter(keepNode) }));
  const groupText = ({ group, nodes }) => nodes.length === group.nodes.length
    ? text.slice(group.start, group.end)
    : nodes.map(ref => text.slice(ref.start, ref.end)).join(' & ');
  const segments = [];
  let current = null;
  const close = () => {
    if (!current) return;
    if (current.size > 1 || current.refs.some(ref => isNeeded(model, ref, removedIds))) segments.push(current.text);
    current = null;
  };
  groups.forEach((entry, g) => {
    if (!entry.nodes.length) { close(); return; }
    if (current && g > 0 && groups[g - 1].nodes.length && !dropLink(g - 1)) {
      current.text += text.slice(stmt.groups[g - 1].end, stmt.groups[g].start) + groupText(entry);
      current.size++;
      current.refs.push(...entry.nodes);
    } else {
      close();
      current = { text: groupText(entry), size: 1, refs: [...entry.nodes] };
    }
  });
  close();
  for (const ref of detached) if (isNeeded(model, ref, removedIds)) segments.push(text.slice(ref.start, ref.end));
  if (!segments.length) return null;
  return segments.join(`${newline(text)}${indentOf(text, stmt)}`);
}

/** Aggiorna gli indici di `linkStyle`, che Mermaid rifiuta se fuori intervallo. */
function remapLinkStyles(model, map) {
  const edits = [];
  for (const stmt of model.linkStyles) {
    if (stmt.isDefault || !stmt.indices.length) continue;
    const next = stmt.indices.map(({ value }) => map(value)).filter(value => value !== null);
    if (next.length === stmt.indices.length && next.every((value, k) => value === stmt.indices[k].value)) continue;
    if (!next.length) { edits.push(removeStatement(model.text, stmt)); continue; }
    edits.push({ start: stmt.listStart, end: stmt.listEnd, text: next.join(',') });
  }
  return edits;
}

function linkStylesAfterRemoval(model, removed) {
  const sorted = [...removed].sort((a, b) => a - b);
  return remapLinkStyles(model, value => removed.has(value) ? null : value - sorted.filter(r => r < value).length);
}

function linkStylesAfterInsertion(model, index) {
  return remapLinkStyles(model, value => value >= index ? value + 1 : value);
}

/** Primo id libero della forma N1, N2… */
function freshId(model) {
  const taken = new Set([...model.nodes.keys(), ...model.subgraphs.map(s => s.id), ...model.edgeIds]);
  let k = 1;
  while (taken.has(`N${k}`)) k++;
  return `N${k}`;
}

function edgesBefore(model, position) {
  return model.edges.filter(edge => edge.statement.start < position).length;
}

/** Inserisce una nuova riga dopo quella in cui termina `stmt`. */
function insertAfter(model, stmt, line) {
  const position = lineEnd(model.text, stmt.separatorEnd ?? stmt.end);
  return { position, edit: { start: position, end: position, text: `${newline(model.text)}${indentOf(model.text, stmt)}${line}` } };
}

/** Accoda una riga al livello principale del documento. */
function appendRoot(model, line) {
  const { text } = model;
  let position = text.length;
  while (position > 0 && /\s/.test(text[position - 1])) position--;
  return { position, edit: { start: position, end: position, text: `${newline(text)}${bodyIndent(model)}${line}` } };
}

/** Ultima istruzione del blocco (radice o sottografo) che cita uno dei nodi. */
function anchorIn(model, ids) {
  const firsts = ids.map(id => requireNode(model, id).refs[0]);
  const block = firsts[0].statement.parent;
  if (firsts.some(ref => ref.statement.parent !== block)) return null;
  let anchor = null;
  for (const stmt of model.statements) {
    if (stmt.kind === 'chain' && stmt.parent === block && stmt.groups.some(g => g.nodes.some(ref => ids.includes(ref.id)))) anchor = stmt;
  }
  return anchor;
}

/* ---------------------------------------------------------- operazioni */

export function renameNode(text, id, label) {
  const model = load(text);
  const node = requireNode(model, id);
  const value = cleanLabel(label);
  if (!value) throw new EditError('empty-label');
  if (node.refs.some(ref => ref.metadata)) throw new EditError('metadata-node', { id });
  const ref = nodeDefinition(model, id);
  if (ref) {
    const { def } = ref;
    return { edits: [{ start: def.contentStart, end: def.contentEnd, text: encodeNodeLabel(value, def, text) }], selection: { kind: 'node', id } };
  }
  const first = node.refs[0];
  return { edits: [{ start: first.idEnd, end: first.idEnd, text: `[${encodeNodeLabel(value, null)}]` }], selection: { kind: 'node', id } };
}

export function setNodeShape(text, id, shapeName) {
  const model = load(text);
  const node = requireNode(model, id);
  const shape = SHAPES.find(s => s.name === shapeName);
  if (!shape) throw new EditError('unknown-shape', { shape: shapeName });
  if (node.refs.some(ref => ref.metadata)) throw new EditError('metadata-node', { id });
  const ref = nodeDefinition(model, id);
  if (!ref) {
    const first = node.refs[0];
    return { edits: [{ start: first.idEnd, end: first.idEnd, text: `${shape.open}${encodeNodeLabel(id, null)}${shape.close}` }], selection: { kind: 'node', id } };
  }
  const { def } = ref;
  if (def.shape === shape.name) return { edits: [], selection: { kind: 'node', id } };
  const content = text.slice(def.contentStart, def.contentEnd);
  const edits = [
    { start: def.start, end: def.contentStart, text: shape.open },
    { start: def.contentEnd, end: def.end, text: shape.close },
  ];
  // Le barre oblique nel testo nudo cambiano significato con le forme inclinate.
  if (!def.quoted && /[\/\\]/.test(content)) edits.splice(1, 0, { start: def.contentStart, end: def.contentEnd, text: quote(content) });
  return { edits, selection: { kind: 'node', id } };
}

export function setEdgeLabel(text, id, label) {
  const model = load(text);
  const edge = requireEdge(model, id);
  const link = edge.statement.links[edge.link];
  const value = cleanLabel(label);
  const selection = { kind: 'edge', index: edge.index };
  if (!link.label) {
    if (!value) return { edits: [], selection };
    return { edits: [{ start: link.opEnd, end: link.opEnd, text: `|${encodeEdgeLabel(value, null, link.kind)}|` }], selection };
  }
  if (value) {
    return { edits: [{ start: link.label.contentStart, end: link.label.contentEnd, text: encodeEdgeLabel(value, link.label, link.kind, text) }], selection };
  }
  if (link.label.form === 'pipe') {
    let end = link.label.end;
    const hadSpace = link.label.start > link.opEnd;
    while (hadSpace && (text[end] === ' ' || text[end] === '\t')) end++;
    return { edits: [{ start: hadSpace ? link.opEnd : link.label.start, end: hadSpace ? end : link.label.end, text: hadSpace ? ' ' : '' }], selection };
  }
  // `-- testo -->` torna a essere l'arco semplice equivalente.
  const plain = link.kind === 'dotted' && !link.op.startsWith('-') ? `${link.startMarker}-${link.op}` : `${link.startMarker}${link.op}`;
  return { edits: [{ start: link.opStart, end: link.end, text: plain }], selection };
}

export function addNode(text, label) {
  const model = load(text);
  const value = cleanLabel(label);
  if (!value) throw new EditError('empty-label');
  const id = freshId(model);
  const { edit } = appendRoot(model, `${id}[${encodeNodeLabel(value, null)}]`);
  return { edits: [edit], selection: { kind: 'node', id } };
}

export function addConnectedNode(text, from, label) {
  const model = load(text);
  requireNode(model, from);
  const value = cleanLabel(label);
  if (!value) throw new EditError('empty-label');
  const id = freshId(model);
  const line = `${from} --> ${id}[${encodeNodeLabel(value, null)}]`;
  const anchor = anchorIn(model, [from]);
  const { position, edit } = anchor ? insertAfter(model, anchor, line) : appendRoot(model, line);
  return { edits: [edit, ...linkStylesAfterInsertion(model, edgesBefore(model, position))], selection: { kind: 'node', id } };
}

/** Nuovo nodo che punta a `to`: compare prima di lui nel flusso. */
export function addParentNode(text, to, label) {
  const model = load(text);
  requireNode(model, to);
  const value = cleanLabel(label);
  if (!value) throw new EditError('empty-label');
  const id = freshId(model);
  const line = `${id}[${encodeNodeLabel(value, null)}] --> ${to}`;
  const anchor = anchorIn(model, [to]);
  const { position, edit } = anchor ? insertAfter(model, anchor, line) : appendRoot(model, line);
  return { edits: [edit, ...linkStylesAfterInsertion(model, edgesBefore(model, position))], selection: { kind: 'node', id } };
}

/**
 * Nuovo nodo allo stesso livello di `of`: figlio del suo primo genitore, nello
 * stesso blocco di `of`. Senza genitori diventa un nodo isolato accanto a lui.
 */
export function addSiblingNode(text, of, label) {
  const model = load(text);
  requireNode(model, of);
  const value = cleanLabel(label);
  if (!value) throw new EditError('empty-label');
  const id = freshId(model);
  return placeSibling(model, of, id, `${id}[${encodeNodeLabel(value, null)}]`);
}

function placeSibling(model, of, id, node) {
  const { text } = model;
  const parent = model.edges.find(edge => edge.to === of && edge.from !== of)?.from;
  const anchor = anchorIn(model, [of]);
  const place = line => (anchor ? insertAfter(model, anchor, line) : appendRoot(model, line));
  const selection = { kind: 'node', id };
  if (!parent) return { edits: [place(node).edit], selection };
  if (anchorIn(model, [of, parent])) {
    const { position, edit } = place(`${parent} --> ${node}`);
    return { edits: [edit, ...linkStylesAfterInsertion(model, edgesBefore(model, position))], selection };
  }
  // Genitore in un altro sottografo: citarlo qui lo sposterebbe (Mermaid). Il nodo
  // nasce nel blocco del fratello e l'arco va al livello principale, in fondo.
  return { edits: mergeInsertions([place(node).edit, appendRoot(model, `${parent} --> ${id}`).edit]), selection };
}

/** Inserimenti nello stesso punto: un solo inserimento, nell'ordine dato. */
function mergeInsertions(edits) {
  const out = [];
  for (const edit of edits) {
    const same = out.find(other => other.start === edit.start && other.end === edit.end && edit.start === edit.end);
    if (same) same.text += edit.text;
    else out.push({ ...edit });
  }
  return out;
}

/** Copia di un nodo accanto all'originale: stesso testo, forma, classi e colore. */
export function duplicateNode(text, id) {
  const model = load(text);
  const node = requireNode(model, id);
  if (node.refs.some(ref => ref.metadata)) throw new EditError('metadata-node', { id });
  const copy = freshId(model);
  const def = nodeDefinition(model, id)?.def;
  const classes = [
    ...node.refs.filter(ref => ref.className).map(ref => text.slice(ref.className.start + 3, ref.className.end)),
    ...model.references.filter(stmt => stmt.kind === 'class' && stmt.ids.some(entry => entry.id === id))
      .map(stmt => text.slice(stmt.listEnd, stmt.end).trim().replace(/;$/, '')),
  ].filter(name => /^[\w-]+$/.test(name));
  // Mermaid accetta una sola classe dopo `:::`: vale l'ultima assegnata.
  const shape = def ? text.slice(def.start, def.end) : `[${encodeNodeLabel(id, null)}]`;
  const result = placeSibling(model, id, copy, `${copy}${shape}${classes.length ? `:::${classes.at(-1)}` : ''}`);
  const style = nodeStyle(model, id);
  if (style?.propsStart === undefined) return result;
  const styled = appendRoot(model, `style ${copy} ${text.slice(style.propsStart, style.end)}`).edit;
  return { ...result, edits: mergeInsertions([...result.edits, styled]) };
}

/** Nuovo nodo in mezzo a un arco: `A -->|x| B` diventa `A -->|x| N1[…] --> B`. */
export function insertNodeOnEdge(text, id, label) {
  const model = load(text);
  const edge = requireEdge(model, id);
  const stmt = edge.statement;
  const right = stmt.groups[edge.link + 1];
  if (stmt.groups[edge.link].nodes.length !== 1 || right.nodes.length !== 1) throw new EditError('multi-node-edge', { id });
  const value = cleanLabel(label);
  if (!value) throw new EditError('empty-label');
  const created = freshId(model);
  const kind = edgeType(stmt.links[edge.link]);
  const op = EDGE_TYPES[kind]?.op ?? '~~~';
  return {
    edits: [
      { start: right.start, end: right.start, text: `${created}[${encodeNodeLabel(value, null)}] ${op} ` },
      ...linkStylesAfterInsertion(model, edge.index + 1),
    ],
    selection: { kind: 'node', id: created },
  };
}

/** Cambia solo l'operatore dell'arco, conservando etichetta, id e marcatore iniziale. */
export function setEdgeType(text, id, kind) {
  const model = load(text);
  const edge = requireEdge(model, id);
  const type = EDGE_TYPES[kind];
  if (!type) throw new EditError('unknown-edge-type', { type: kind });
  const link = edge.statement.links[edge.link];
  const selection = { kind: 'edge', index: edge.index };
  if (edgeType(link) === kind) return { edits: [], selection };
  // Un arco bidirezionale resta tale con la punta corrispondente; un tratto senza punta non ne ha.
  const start = link.startMarker ? { arrow: '<', circle: 'o', cross: 'x', dotted: '<', thick: '<', open: '' }[kind] : '';
  if (link.label?.form === 'inline') {
    return { edits: [
      { start: link.opStart, end: link.opEnd, text: `${start}${type.open}` },
      { start: link.label.closeStart, end: link.end, text: type.close },
    ], selection };
  }
  return { edits: [{ start: link.opStart, end: link.opEnd, text: `${start}${type.op}` }], selection };
}

/** Direzione del diagramma nell'intestazione (`flowchart LR`). */
export function setDirection(text, direction) {
  const model = load(text);
  if (!DIRECTIONS.includes(direction)) throw new EditError('unknown-direction', { direction });
  const { header } = model;
  if (normalizeDirection(header.direction) === direction && header.direction) return { edits: [], selection: null };
  const keyword = header.start + header.keyword.length;
  if (!header.direction) return { edits: [{ start: keyword, end: keyword, text: ` ${direction}` }], selection: null };
  const start = text.lastIndexOf(header.direction, header.end);
  return { edits: [{ start, end: start + header.direction.length, text: direction }], selection: null };
}

/** Stile di un nodo tramite `style id ...`; con `null` o stringa vuota lo toglie. */
export function setNodeStyle(text, id, style) {
  const model = load(text);
  requireNode(model, id);
  const value = String(style ?? '').trim();
  if (/[\n;]/.test(value)) throw new EditError('invalid-style');
  const existing = model.references.filter(stmt => stmt.kind === 'style' && stmt.ids[0]?.id === id);
  const selection = { kind: 'node', id };
  if (!value) return { edits: mergeLineRemovals(existing.map(stmt => removeStatement(text, stmt))), selection };
  const last = nodeStyle(model, id);
  if (last?.propsStart !== undefined) {
    if (text.slice(last.propsStart, last.end) === value) return { edits: [], selection };
    return { edits: [{ start: last.propsStart, end: last.end, text: value }], selection };
  }
  return { edits: [appendRoot(model, `style ${id} ${value}`).edit], selection };
}

export function connectNodes(text, from, to) {
  const model = load(text);
  requireNode(model, from);
  requireNode(model, to);
  const line = `${from} --> ${to}`;
  // Nello stesso sottografo l'arco resta lì; altrimenti va al livello principale,
  // dove non cambia l'appartenenza dei nodi ai sottografi.
  const anchor = anchorIn(model, [from, to]);
  const { position, edit } = anchor ? insertAfter(model, anchor, line) : appendRoot(model, line);
  const index = edgesBefore(model, position);
  return { edits: [edit, ...linkStylesAfterInsertion(model, index)], selection: { kind: 'edge', index } };
}

export function deleteNode(text, id) {
  const model = load(text);
  const node = requireNode(model, id);
  const removedIds = new Set([id]);
  const edits = [];
  for (const stmt of new Set(node.refs.map(ref => ref.statement))) {
    const edit = replaceStatement(text, stmt, rewriteChain(model, stmt, { keepNode: ref => ref.id !== id, removedIds }));
    if (edit) edits.push(edit);
  }
  for (const stmt of model.references) {
    const hits = stmt.ids.filter(entry => entry.id === id);
    if (!hits.length) continue;
    const rest = stmt.ids.filter(entry => entry.id !== id);
    if (stmt.kind !== 'class' || !rest.length) edits.push(removeStatement(text, stmt));
    else edits.push({ start: stmt.listStart, end: stmt.listEnd, text: rest.map(entry => entry.id).join(',') });
  }
  const removed = new Set(model.edges.filter(e => e.from === id || e.to === id).map(e => e.index));
  edits.push(...linkStylesAfterRemoval(model, removed));
  return { edits: mergeLineRemovals(edits), selection: null };
}

export function deleteEdge(text, id) {
  const model = load(text);
  const edge = requireEdge(model, id);
  const stmt = edge.statement;
  const l = edge.link;
  const left = stmt.groups[l], right = stmt.groups[l + 1];
  let replacement;
  if (left.nodes.length === 1 && right.nodes.length === 1) {
    replacement = rewriteChain(model, stmt, { dropLink: k => k === l });
  } else if (l === 0 && right.nodes.length === 1) {
    // `A & B --> C`: si toglie A dal gruppo iniziale e lo si conserva da solo se serve.
    replacement = rewriteChain(model, stmt, { keepNode: ref => ref !== edge.fromRef, detached: [edge.fromRef] });
  } else if (l === stmt.links.length - 1 && left.nodes.length === 1) {
    replacement = rewriteChain(model, stmt, { keepNode: ref => ref !== edge.toRef, detached: [edge.toRef] });
  } else {
    throw new EditError('multi-node-edge', { id });
  }
  const edit = replaceStatement(text, stmt, replacement);
  return { edits: [edit, ...linkStylesAfterRemoval(model, new Set([edge.index]))].filter(Boolean), selection: null };
}

export function reverseEdge(text, id) {
  const model = load(text);
  const edge = requireEdge(model, id);
  const stmt = edge.statement;
  const l = edge.link;
  const left = stmt.groups[l], right = stmt.groups[l + 1];
  if (left.nodes.length !== 1 || right.nodes.length !== 1) throw new EditError('multi-node-edge', { id });
  const slice = (a, b) => text.slice(a, b);
  const between = slice(left.end, right.start);
  const selection = { kind: 'edge', index: edge.index };
  if (stmt.groups.length === 2) {
    return { edits: [{ start: left.start, end: right.end, text: slice(right.start, right.end) + between + slice(left.start, left.end) }], selection };
  }
  // In una catena l'arco invertito diventa un'istruzione a sé, nello stesso ordine.
  const last = stmt.groups.length - 1;
  const parts = [];
  if (l > 0) parts.push(slice(stmt.start, left.end));
  parts.push(slice(right.start, right.end) + between + (l > 0 ? left.nodes[0].id : slice(left.start, left.end)));
  if (l + 1 < last) parts.push(right.nodes[0].id + slice(right.end, stmt.end));
  const replacement = parts.join(`${newline(text)}${indentOf(text, stmt)}`);
  return { edits: [{ start: stmt.start, end: stmt.end, text: replacement }], selection };
}

/** Righe adiacenti rimosse insieme restano sostituzioni distinte e compatibili. */
function mergeLineRemovals(edits) {
  const sorted = edits.filter(Boolean).sort((a, b) => a.start - b.start);
  const out = [];
  for (const edit of sorted) {
    const previous = out.at(-1);
    if (previous && edit.start < previous.end) {
      // Due rimozioni che si toccano (stessa riga): si uniscono.
      previous.end = Math.max(previous.end, edit.end);
      previous.text += edit.text;
      continue;
    }
    out.push({ ...edit });
  }
  return out;
}
