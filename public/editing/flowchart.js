/* Lettura del sorgente di un flowchart Mermaid con le posizioni nel testo.
 *
 * Il modulo è puro: niente DOM, VS Code o Bun. Riconosce solo ciò che serve
 * all'editing (nodi, archi, sottografi e le istruzioni che citano nodi o archi)
 * e segnala come non supportato tutto ciò che non sa leggere con certezza,
 * così un'operazione non può mai produrre una patch su un testo frainteso.
 *
 * Gli archi ricevono lo stesso id che Mermaid e Pele scrivono in `data-id`:
 * `L_<da>_<a>_<n>`, con n = 0 per la prima coppia e poi conteggio + 1, oppure
 * l'id dichiarato con la sintassi `A e1@--> B`.
 */

import { decodeLabelText } from './label.js';

export class EditError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = 'EditError';
    this.code = code;
    Object.assign(this, details);
  }
}

/** Forme scritte con delimitatori. L'ordine conta: prima i delimitatori più lunghi. */
export const SHAPES = [
  { name: 'double-circle', open: '(((', close: ')))' },
  { name: 'circle', open: '((', close: '))' },
  { name: 'stadium', open: '([', close: '])' },
  { name: 'subroutine', open: '[[', close: ']]' },
  { name: 'cylinder', open: '[(', close: ')]' },
  { name: 'parallelogram', open: '[/', close: '/]' },
  { name: 'trapezoid', open: '[/', close: '\\]' },
  { name: 'parallelogram-alt', open: '[\\', close: '\\]' },
  { name: 'trapezoid-alt', open: '[\\', close: '/]' },
  { name: 'hexagon', open: '{{', close: '}}' },
  { name: 'rounded', open: '(', close: ')' },
  { name: 'rect', open: '[', close: ']' },
  { name: 'diamond', open: '{', close: '}' },
  { name: 'asymmetric', open: '>', close: ']' },
];
const OPENERS = [...new Set(SHAPES.map(shape => shape.open))];

const ID_CHAR = /[A-Za-z0-9!#$%&'*+.`?\\_/ª-￿]/;
const KEYWORDS = /^(?:subgraph|end|direction|classDef|class|style|linkStyle|click|accTitle|accDescr|call|href|default|interpolate|flowchart|graph)$/;

const FULL_LINKS = [
  { kind: 'normal', re: /^[xo<]?--+[-xo>]/ },
  { kind: 'thick', re: /^[xo<]?==+[=xo>]/ },
  { kind: 'dotted', re: /^[xo<]?-?\.+-[xo>]?/ },
  { kind: 'invisible', re: /^~~~+/ },
];
const START_LINKS = [
  { kind: 'normal', re: /^[xo<]?--/, close: /^[ \t]*[xo<]?--+[-xo>]/, forbidden: '-' },
  { kind: 'thick', re: /^[xo<]?==/, close: /^[ \t]*[xo<]?==+[=xo>]/, forbidden: '=' },
  { kind: 'dotted', re: /^[xo<]?-\./, close: /^[ \t]*[xo<]?-?\.+-[xo>]?/, forbidden: '.' },
];

const isSpace = c => c === ' ' || c === '\t' || c === '\r';
const isIdStart = (text, i) => ID_CHAR.test(text[i] ?? '') && text[i] !== '&';

export function isValidNodeId(id) {
  return /^[A-Za-z0-9_ª-￿][A-Za-z0-9_\-ª-￿]*$/.test(id) && !/-$/.test(id) && !KEYWORDS.test(id) && !/^end\b/.test(id) && !/^(?:o|x)$/.test(id);
}

/** Restituisce il modello del flowchart oppure `{ ok: false, reason }`. */
export function parseFlowchart(text) {
  if (typeof text !== 'string') throw new TypeError('source must be a string');
  const n = text.length;
  let i = 0;

  const lineStartOf = p => text.lastIndexOf('\n', p - 1) + 1;
  const lineEndOf = p => { const e = text.indexOf('\n', p); return e === -1 ? n : e; };
  const lineNumber = p => text.slice(0, p).split('\n').length;
  const unsupported = p => ({ ok: false, reason: 'unsupported-syntax', line: lineNumber(p), offset: p });
  const skipHSpace = p => { while (p < n && isSpace(text[p])) p++; return p; };

  /* Frontmatter, righe vuote, commenti e direttive prima dell'intestazione. */
  if (/^---[ \t]*\r?\n/.test(text)) {
    const close = /\r?\n---[ \t]*(?:\r?\n|$)/g;
    close.lastIndex = 3;
    const match = close.exec(text);
    if (!match) return { ok: false, reason: 'unsupported-syntax', line: 1, offset: 0 };
    i = match.index + match[0].length;
  }
  const skipTrivia = (p, { newlines = true } = {}) => {
    for (;;) {
      const before = p;
      p = skipHSpace(p);
      if (text.startsWith('%%{', p)) {
        const end = text.indexOf('}%%', p + 3);
        if (end === -1) return { error: p };
        p = end + 3;
        continue;
      }
      if (text.startsWith('%%', p)) { p = lineEndOf(p); continue; }
      if (newlines && text[p] === '\n') { p++; continue; }
      if (p === before) return { p };
    }
  };
  let trivia = skipTrivia(i);
  if (trivia.error !== undefined) return unsupported(trivia.error);
  i = trivia.p;

  const header = /^(flowchart-elk|flowchart|graph)\b[ \t]*(TB|TD|BT|RL|LR|<|>|\^|v(?![\w-]))?/.exec(text.slice(i));
  if (!header) {
    const word = /^[\w-]+/.exec(text.slice(i))?.[0] ?? '';
    return { ok: false, reason: word ? 'not-flowchart' : 'empty', diagram: word };
  }
  const model = {
    ok: true,
    text,
    header: { start: i, end: i + header[0].length, keyword: header[1], direction: header[2] ?? null },
    statements: [],
    subgraphs: [],
    nodes: new Map(),
    edges: [],
    references: [],   // class / style / click
    linkStyles: [],
    edgeIds: new Set(),
  };
  i = model.header.end;

  const stack = [];   // sottografi aperti
  const parent = () => stack.at(-1) ?? null;

  function readQuoted(p) {
    // Mermaid non ha sequenze di escape nelle stringhe: si chiude alla prima virgoletta.
    const close = text.indexOf('"', p + 1);
    return close === -1 ? -1 : close + 1;
  }

  function readId(p) {
    if (!isIdStart(text, p) || text[p] === '"') return null;
    let q = p;
    while (q < n) {
      const c = text[q];
      if (c === '-') {
        const next = text[q + 1];
        if (next === '>' || next === '-' || next === '.' || next === undefined) break;
        q++; continue;
      }
      if (!ID_CHAR.test(c)) break;
      q++;
    }
    return q > p ? q : null;
  }

  /** Delimitatori di forma e testo della label dopo l'id. */
  function readShape(p) {
    const open = OPENERS.find(o => text.startsWith(o, p));
    if (!open) return null;
    const candidates = SHAPES.filter(shape => shape.open === open);
    let q = p + open.length;
    const contentStart = q;
    let quoted = false, markdown = false;
    if (text[q] === '"') {
      const end = readQuoted(q);
      if (end === -1) return { error: q };
      quoted = true;
      markdown = text[q + 1] === '`' && text[end - 2] === '`' && end - q >= 4;
      q = end;
      const shape = candidates.find(s => text.startsWith(s.close, q));
      if (!shape) return { error: q };
      return { shape: shape.name, open, close: shape.close, start: p, end: q + shape.close.length, contentStart, contentEnd: q, quoted, markdown };
    }
    while (q < n) {
      const shape = candidates.find(s => text.startsWith(s.close, q));
      if (shape) {
        return { shape: shape.name, open, close: shape.close, start: p, end: q + shape.close.length, contentStart, contentEnd: q, quoted, markdown };
      }
      const c = text[q];
      if (c === '\n' || '[](){}"'.includes(c)) return { error: q };
      q++;
    }
    return { error: q };
  }

  /** `@{ ... }` con stringhe tra virgolette. */
  function readMetadata(p) {
    let q = p + 2;
    while (q < n) {
      if (text[q] === '"') { q = readQuoted(q); if (q === -1) return { error: p }; continue; }
      if (text[q] === '}') return { start: p, end: q + 1 };
      q++;
    }
    return { error: p };
  }

  function readNode(p) {
    const idEnd = readId(p);
    if (idEnd === null) return null;
    const id = text.slice(p, idEnd);
    if (KEYWORDS.test(id)) return { error: p };
    const node = { id, start: p, idEnd, end: idEnd, def: null, metadata: null, className: null };
    let q = idEnd;
    if (text.startsWith('@{', q)) {
      const meta = readMetadata(q);
      if (meta.error !== undefined) return { error: meta.error };
      node.metadata = meta;
      q = meta.end;
    } else {
      const shape = readShape(q);
      if (shape?.error !== undefined) return { error: shape.error };
      if (shape) { node.def = shape; q = shape.end; }
    }
    const cls = /^:::[\w-]+/.exec(text.slice(q, q + 200));
    if (cls) { node.className = { start: q, end: q + cls[0].length }; q += cls[0].length; }
    node.end = q;
    return node;
  }

  function readGroup(p) {
    const first = readNode(p);
    if (!first || first.error !== undefined) return first;
    const group = { start: p, end: first.end, nodes: [first] };
    let q = first.end;
    for (;;) {
      const amp = skipHSpace(q);
      if (text[amp] !== '&') break;
      const next = readNode(skipHSpace(amp + 1));
      if (!next || next.error !== undefined) return next ?? { error: amp };
      group.nodes.push(next);
      group.end = q = next.end;
    }
    return group;
  }

  function markers(op) {
    const start = 'xo<'.includes(op[0]) ? op[0] : '';
    const last = op.at(-1);
    return { startMarker: start, endMarker: 'xo>'.includes(last) ? last : '' };
  }

  /** Legge un arco a partire da `p` (spazi orizzontali già saltati). */
  function readLink(p) {
    const rest = text.slice(p, p + 400);
    let edgeId = null;
    const declared = /^([^\s"@]+)@(?=[^{"])/.exec(rest);
    let q = p;
    if (declared) {
      edgeId = { start: p, end: p + declared[0].length, value: declared[1] };
      q = p + declared[0].length;
    }
    const tail = text.slice(q, q + 400);
    for (const { kind, re } of FULL_LINKS) {
      const match = re.exec(tail);
      if (!match) continue;
      const op = match[0];
      const link = { kind, start: p, opStart: q, opEnd: q + op.length, end: q + op.length, op, ...markers(op), edgeId, label: null };
      let r = skipHSpace(link.end);
      if (text[r] === '|') {
        let content = r + 1;
        let close;
        let quoted = false, markdown = false;
        const inner = skipHSpace(content);
        if (text[inner] === '"') {
          const end = readQuoted(inner);
          if (end === -1) return { error: inner };
          quoted = true;
          markdown = text[inner + 1] === '`' && text[end - 2] === '`' && end - inner >= 4;
          close = skipHSpace(end);
          if (text[close] !== '|') return { error: close };
          link.label = { form: 'pipe', start: r, end: close + 1, contentStart: inner, contentEnd: end, quoted, markdown };
        } else {
          close = content;
          while (close < n && text[close] !== '|') {
            if ('[](){}"\n'.includes(text[close])) return { error: close };
            close++;
          }
          if (text[close] !== '|') return { error: close };
          link.label = { form: 'pipe', start: r, end: close + 1, contentStart: content, contentEnd: close, quoted, markdown };
        }
        link.end = close + 1;
      }
      return link;
    }
    for (const { kind, re, close, forbidden } of START_LINKS) {
      const match = re.exec(tail);
      if (!match) continue;
      const openEnd = q + match[0].length;
      let r = skipHSpace(openEnd);
      let contentStart = r, contentEnd, quoted = false, markdown = false;
      if (text[r] === '"') {
        const end = readQuoted(r);
        if (end === -1) return { error: r };
        quoted = true;
        markdown = text[r + 1] === '`' && text[end - 2] === '`' && end - r >= 4;
        contentEnd = end;
        r = end;
        if (!close.test(text.slice(r, r + 200))) return { error: r };
      } else {
        while (r < n && !close.test(text.slice(r, r + 200))) {
          const c = text[r];
          if (c === '\n' || '|"'.includes(c) || (c === forbidden && (kind !== 'normal' || text[r + 1] === '-'))) return { error: r };
          r++;
        }
        if (r >= n) return { error: r };
        contentEnd = r;
        while (contentEnd > contentStart && isSpace(text[contentEnd - 1])) contentEnd--;
      }
      const closing = close.exec(text.slice(r, r + 200))[0];
      const closeStart = r + closing.length - closing.trimStart().length;
      const closeOp = text.slice(closeStart, r + closing.length);
      const op = match[0];
      if (contentEnd === contentStart) return { error: contentStart };
      return {
        kind, start: p, opStart: q, opEnd: openEnd, end: r + closing.length, op: closeOp,
        startMarker: 'xo<'.includes(op[0]) && op.length > 2 ? op[0] : '',
        endMarker: 'xo>'.includes(closeOp.at(-1)) ? closeOp.at(-1) : '',
        edgeId,
        label: { form: 'inline', start: q, end: r + closing.length, contentStart, contentEnd, quoted, markdown, closeStart },
      };
    }
    return null;
  }

  function finishStatement(stmt, p) {
    // Separatore: `;` oppure fine riga. Mermaid non accetta commenti `%%` a fine riga.
    p = skipHSpace(p);
    if (text[p] === ';') { stmt.separatorEnd = p + 1; p++; }
    p = skipHSpace(p);
    if (p < n && text[p] !== '\n' && stmt.separatorEnd === undefined) return { error: p };
    return { p };
  }

  /** Istruzioni con parola chiave: si conservano grezze fino a fine riga. */
  function readKeyword(p) {
    const rest = text.slice(p, lineEndOf(p));
    let match;
    const raw = (kind, extra = {}) => {
      // Una riga grezza non può contenere altre istruzioni dopo un `;`.
      if (kind !== 'accessibility' && /;[ \t\r]*[^\s%]/.test(rest.replace(/"[^"\n]*"/g, '""'))) throw new EditError('unsupported-syntax', { offset: p });
      const end = p + rest.replace(/[ \t\r]+$/, '').length;
      return { kind, start: p, end, ...extra };
    };
    if ((match = /^subgraph\b/.exec(rest))) {
      const after = rest.slice(match[0].length);
      const id = /^[ \t]+([^\s\[\]"(){};]+)/.exec(after)?.[1] ?? null;
      const stmt = raw('subgraph', { subgraphId: id });
      return { stmt, p: lineEndOf(p) };
    }
    if ((match = /^end\b/.exec(rest))) {
      const stmt = { kind: 'end', start: p, end: p + 3 };
      return { stmt, p: p + 3, separated: true };
    }
    if (/^accDescr\s*\{/.test(rest)) {
      const close = text.indexOf('}', p);
      if (close === -1) return { error: p };
      return { stmt: { kind: 'accDescr', start: p, end: close + 1 }, p: close + 1, separated: true };
    }
    if (/^(?:accTitle|accDescr)\s*:/.test(rest)) return { stmt: raw('accessibility'), p: lineEndOf(p) };
    if (/^direction\b/.test(rest)) return { stmt: raw('direction'), p: lineEndOf(p) };
    if (/^classDef\b/.test(rest)) return { stmt: raw('classDef'), p: lineEndOf(p) };
    if ((match = /^(class|style|click)([ \t]+)([^\s]+)/.exec(rest)) && /^(?:class|style|click)\b/.test(rest)) {
      const listStart = p + match[1].length + match[2].length;
      const list = match[3];
      const ids = [];
      if (match[1] === 'class') {
        let offset = 0;
        for (const part of list.split(',')) {
          const lead = part.length - part.trimStart().length;
          ids.push({ id: part.trim(), start: listStart + offset + lead, end: listStart + offset + lead + part.trim().length });
          offset += part.length + 1;
        }
      } else {
        const id = list.split(',')[0];
        ids.push({ id, start: listStart, end: listStart + id.length });
      }
      const extra = { ids, listStart, listEnd: listStart + list.length };
      if (match[1] === 'style') {
        // Proprietà dopo l'id: `style A fill:#fff,stroke:#000`.
        const lead = /^[ \t]*/.exec(rest.slice(match[0].length))[0].length;
        extra.propsStart = p + match[0].length + lead;
      }
      const stmt = raw(match[1], extra);
      return { stmt, p: lineEndOf(p) };
    }
    if (/^(?:class|style|click)\b/.test(rest)) return { stmt: raw('raw'), p: lineEndOf(p) };
    if ((match = /^linkStyle([ \t]+)(default|\d+(?:[ \t]*,[ \t]*\d+)*)/.exec(rest))) {
      const listStart = p + 9 + match[1].length;
      const indices = [];
      if (match[2] !== 'default') {
        const re = /\d+/g;
        let m;
        while ((m = re.exec(match[2]))) indices.push({ value: Number(m[0]), start: listStart + m.index, end: listStart + m.index + m[0].length });
      }
      const stmt = raw('linkStyle', { indices, listStart, listEnd: listStart + match[2].length, isDefault: match[2] === 'default' });
      return { stmt, p: lineEndOf(p) };
    }
    if (/^linkStyle\b/.test(rest)) return { stmt: raw('raw'), p: lineEndOf(p) };
    return null;
  }

  for (;;) {
    trivia = skipTrivia(i);
    if (trivia.error !== undefined) return unsupported(trivia.error);
    i = trivia.p;
    if (text[i] === ';') { i++; continue; }
    if (i >= n) break;

    let keyword;
    try { keyword = readKeyword(i); } catch (error) { if (error instanceof EditError) return unsupported(error.offset); throw error; }
    if (keyword?.error !== undefined) return unsupported(keyword.error);
    if (keyword) {
      const stmt = { ...keyword.stmt, parent: parent(), lineStart: lineStartOf(keyword.stmt.start) };
      if (keyword.separated) {
        const done = finishStatement(stmt, keyword.p);
        if (done.error !== undefined) return unsupported(done.error);
        i = done.p;
      } else i = keyword.p;
      model.statements.push(stmt);
      if (stmt.kind === 'subgraph') {
        const subgraph = { id: stmt.subgraphId, statement: stmt, parent: parent(), end: null };
        model.subgraphs.push(subgraph);
        stack.push(subgraph);
      } else if (stmt.kind === 'end') {
        const open = stack.pop();
        if (!open) return unsupported(stmt.start);
        open.end = stmt;
        stmt.parent = parent();
      } else if (['class', 'style', 'click'].includes(stmt.kind)) {
        model.references.push(stmt);
      } else if (stmt.kind === 'linkStyle') {
        model.linkStyles.push(stmt);
      }
      continue;
    }

    /* Catena di nodi e archi: G0 L1 G1 L2 G2 ... */
    const stmt = { kind: 'chain', start: i, end: i, groups: [], links: [], parent: parent(), lineStart: lineStartOf(i) };
    const first = readGroup(i);
    if (!first || first.error !== undefined) return unsupported(first?.error ?? i);
    stmt.groups.push(first);
    let p = first.end;
    for (;;) {
      const q = skipHSpace(p);
      const link = readLink(q);
      if (!link) break;
      if (link.error !== undefined) return unsupported(link.error);
      // Mermaid ammette un a capo dopo l'operatore dell'arco.
      let r = link.end;
      while (r < n && (isSpace(text[r]) || text[r] === '\n')) r++;
      const group = readGroup(r);
      if (!group || group.error !== undefined) return unsupported(group?.error ?? r);
      stmt.links.push(link);
      stmt.groups.push(group);
      p = group.end;
    }
    stmt.end = p;
    const done = finishStatement(stmt, p);
    if (done.error !== undefined) return unsupported(done.error);
    i = done.p;
    model.statements.push(stmt);
  }
  if (stack.length) return unsupported(stack.at(-1).statement.start);

  /* Indici di nodi e archi, nello stesso ordine in cui li registra Mermaid. */
  const pairs = new Map();
  for (const stmt of model.statements) {
    if (stmt.kind !== 'chain') continue;
    for (const [g, group] of stmt.groups.entries()) {
      for (const [k, ref] of group.nodes.entries()) {
        ref.statement = stmt; ref.group = g; ref.index = k;
        if (!model.nodes.has(ref.id)) model.nodes.set(ref.id, { id: ref.id, refs: [] });
        model.nodes.get(ref.id).refs.push(ref);
      }
    }
    for (const [l, link] of stmt.links.entries()) {
      link.edges = [];
      for (const from of stmt.groups[l].nodes) {
        for (const to of stmt.groups[l + 1].nodes) {
          const key = `${from.id}\u0000${to.id}`;
          const count = pairs.get(key) ?? 0;
          pairs.set(key, count + 1);
          let id;
          if (link.edgeId && !model.edgeIds.has(link.edgeId.value)) id = link.edgeId.value;
          else id = `L_${from.id}_${to.id}_${count === 0 ? 0 : count + 1}`;
          model.edgeIds.add(id);
          const edge = { id, index: model.edges.length, from: from.id, to: to.id, statement: stmt, link: l, fromRef: from, toRef: to };
          link.edges.push(edge);
          model.edges.push(edge);
        }
      }
    }
  }
  return model;
}

/** Testo modificabile della label: a capo veri e Markdown, senza virgolette ed entità `#quot;`. */
export function decodeLabel(text, range) {
  let value = text.slice(range.contentStart, range.contentEnd);
  if (range.quoted) value = value.slice(1, -1);
  if (range.markdown) value = value.slice(1, -1);
  return decodeLabelText(value);
}

/** Ultima definizione con testo e forma: è quella che Mermaid mostra. */
export function nodeDefinition(model, id) {
  const node = model.nodes.get(id);
  if (!node) return null;
  for (let k = node.refs.length - 1; k >= 0; k--) if (node.refs[k].def) return node.refs[k];
  return null;
}

/** Tipo di arco come lo presenta l'interfaccia. */
export function edgeType(link) {
  if (link.kind === 'dotted' || link.kind === 'thick' || link.kind === 'invisible') return link.kind;
  return { '>': 'arrow', o: 'circle', x: 'cross' }[link.endMarker] ?? 'open';
}

/** Direzione normalizzata: TD equivale a TB, `<`/`>`/`^`/`v` alle forme estese. */
export function normalizeDirection(direction) {
  return { TD: 'TB', '>': 'LR', '<': 'RL', '^': 'BT', v: 'TB' }[direction] ?? direction ?? 'TB';
}

/** Ultima istruzione `style` di un nodo: è quella che vince. */
export function nodeStyle(model, id) {
  let found = null;
  for (const stmt of model.references) if (stmt.kind === 'style' && stmt.ids[0]?.id === id) found = stmt;
  return found;
}

/** Range del testo che rappresenta un nodo o un arco, per evidenziarlo nell'editor. */
function nodeRange(model, id) {
  const ref = nodeDefinition(model, id) ?? model.nodes.get(id).refs[0];
  return { start: ref.start, end: ref.end };
}
function edgeRange(edge) {
  const stmt = edge.statement;
  return { start: stmt.groups[edge.link].start, end: stmt.groups[edge.link + 1].end };
}

/** Nodo o arco nel punto `offset` del sorgente (es. il cursore dell'editor). */
export function locateInFlowchart(text, offset) {
  const model = parseFlowchart(text);
  if (!model.ok) return null;
  for (const stmt of model.statements) {
    if (stmt.kind !== 'chain' || offset < stmt.start || offset > stmt.end) continue;
    for (const group of stmt.groups) {
      for (const ref of group.nodes) if (offset >= ref.start && offset <= ref.end) return { kind: 'node', id: ref.id };
    }
    for (const link of stmt.links) {
      if (offset >= link.start && offset <= link.end && link.edges.length) return { kind: 'edge', id: link.edges[0].id };
    }
  }
  for (const stmt of model.references) {
    if (offset >= stmt.start && offset <= stmt.end) {
      const ref = stmt.ids.find(entry => offset >= entry.start && offset <= entry.end) ?? stmt.ids[0];
      if (ref && model.nodes.has(ref.id)) return { kind: 'node', id: ref.id };
    }
  }
  return null;
}

/** Riassunto serializzabile per l'interfaccia. */
export function describeFlowchart(text) {
  const model = parseFlowchart(text);
  if (!model.ok) return { editable: false, reason: model.reason, line: model.line, diagram: model.diagram };
  const nodes = {};
  for (const [id, node] of model.nodes) {
    const def = nodeDefinition(model, id);
    const style = nodeStyle(model, id);
    nodes[id] = {
      id,
      label: def ? decodeLabel(text, def.def) : id,
      shape: def ? def.def.shape : 'rect',
      metadata: node.refs.some(ref => ref.metadata),
      style: style?.propsStart !== undefined ? text.slice(style.propsStart, style.end) : '',
      range: nodeRange(model, id),
      incoming: model.edges.filter(edge => edge.to === id).map(edge => edge.from),
      outgoing: model.edges.filter(edge => edge.from === id).map(edge => edge.to),
    };
  }
  const edges = {};
  for (const edge of model.edges) {
    const link = edge.statement.links[edge.link];
    const shared = edge.statement.groups[edge.link].nodes.length > 1 || edge.statement.groups[edge.link + 1].nodes.length > 1;
    edges[edge.id] = {
      id: edge.id, from: edge.from, to: edge.to,
      label: link.label ? decodeLabel(text, link.label) : '',
      type: edgeType(link), shared, range: edgeRange(edge),
    };
  }
  return { editable: true, direction: normalizeDirection(model.header.direction), nodes, edges };
}
