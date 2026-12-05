/* Modalità Modifica: operazioni sull'anteprima tradotte in patch del sorgente.
 *
 * Mermaid non memorizza coordinate: il layout viene sempre ricalcolato. Qui
 * quindi non si trascinano nodi, si modificano label, forme, nodi e archi, e
 * ogni operazione diventa una sostituzione minima nel testo (public/editing).
 * L'host decide come applicarla: WorkspaceEdit in VS Code, scrittura sicura
 * via server nel browser.
 */

import { applyOperation, describeFlowchart, parseFlowchart, EditError } from './editing/patch.js';
import { t } from './i18n.js';

/* Pele scrive l'id in `data-id` su nodi e archi. Mermaid lo scrive in `data-id`
 * solo sugli archi; i nodi hanno `id="<svg>-flowchart-<id>-<n>"`. */
const NODE_SELECTOR = '.pele-node[data-id], g.node[id]';
const EDGE_SELECTOR = '.pele-edge[data-id], .pele-edge-label[data-id], path[data-edge][data-id], .edgeLabel [data-id]';
const EDGE_PATHS = '.pele-edge > path:not(.pele-marker), path[data-edge][data-id]';
const SVG_NS = 'http://www.w3.org/2000/svg';
const SHAPE_MENU = ['rect', 'rounded', 'stadium', 'subroutine', 'cylinder', 'circle', 'double-circle', 'diamond',
  'hexagon', 'parallelogram', 'parallelogram-alt', 'trapezoid', 'trapezoid-alt', 'asymmetric'];

export function createVisualEditor({ stage, canvas, switcher, bar, getSource, host, toast, onModeChange }) {
  let enabled = false;
  let info = { editable: false };
  let selection = [];          // [{ kind: 'node' | 'edge', id }]
  let pendingSelection = null; // selezione da ripristinare dopo il prossimo render
  let busy = false;
  let inline = null;

  /* ------------------------------------------------------------ stato */

  function describe() {
    const source = getSource();
    if (!source.trim()) info = { editable: false, reason: 'empty' };
    else if (host.readOnly) info = { editable: false, reason: 'read-only' };
    else info = describeFlowchart(source);
    return info;
  }

  /** Solo le scelte dell'utente diventano preferenze; i default dell'host no. */
  function setEnabled(value, { user = false } = {}) {
    enabled = Boolean(value);
    for (const button of switcher.querySelectorAll('[data-mode]')) {
      button.setAttribute('aria-checked', String((button.dataset.mode === 'edit') === enabled));
    }
    stage.classList.toggle('editing', enabled);
    if (!enabled) { closeInline(false); selection = []; }
    refresh();
    if (user) onModeChange?.(enabled);
  }

  /** Da chiamare dopo ogni render e a ogni cambio del sorgente. */
  function refresh() {
    describe();
    canvas.querySelectorAll('.mv-hit').forEach(el => el.remove());
    canvas.querySelectorAll('.mv-selected').forEach(el => el.classList.remove('mv-selected'));
    if (pendingSelection && info.editable) {
      selection = resolveSelection(pendingSelection);
      pendingSelection = null;
    }
    selection = selection.filter(item => item.kind === 'node' ? info.nodes?.[item.id] : info.edges?.[item.id]);
    if (enabled && info.editable) {
      addHitAreas();
      for (const item of selection) elementsFor(item).forEach(el => el.classList.add('mv-selected'));
    }
    drawBar();
  }

  function resolveSelection(hint) {
    if (hint.kind === 'node') return info.nodes[hint.id] ? [{ kind: 'node', id: hint.id }] : [];
    if (hint.kind === 'edge') {
      const model = parseFlowchart(getSource());
      const edge = model.ok ? model.edges[hint.index] : null;
      return edge ? [{ kind: 'edge', id: edge.id }] : [];
    }
    return [];
  }

  /** Gli archi sono linee sottili: un tracciato trasparente più largo li rende cliccabili. */
  function addHitAreas() {
    for (const path of canvas.querySelectorAll(EDGE_PATHS)) {
      const hit = document.createElementNS(SVG_NS, 'path');
      hit.setAttribute('d', path.getAttribute('d') || '');
      hit.setAttribute('class', 'mv-hit');
      if (path.hasAttribute('data-edge')) { hit.setAttribute('data-edge', 'true'); hit.setAttribute('data-id', path.getAttribute('data-id')); }
      if (path.getAttribute('transform')) hit.setAttribute('transform', path.getAttribute('transform'));
      path.after(hit);
    }
  }

  function nodeIdOf(element) {
    if (element.hasAttribute('data-id')) return element.getAttribute('data-id');
    const prefix = `${element.ownerSVGElement?.id ?? ''}-flowchart-`;
    return element.id.startsWith(prefix) ? element.id.slice(prefix.length).replace(/-\d+$/, '') : null;
  }

  function elementsFor({ kind, id }) {
    if (kind === 'node') return [...canvas.querySelectorAll(NODE_SELECTOR)].filter(el => nodeIdOf(el) === id);
    return [...canvas.querySelectorAll(EDGE_SELECTOR)].filter(el => el.getAttribute('data-id') === id)
      .map(el => el.closest('.edgeLabel') ?? el);
  }

  /** Nodo o arco sotto il puntatore; i sottografi restano esclusi. */
  function targetOf(element) {
    if (!enabled || !info.editable || !(element instanceof Element) || !canvas.contains(element)) return null;
    const node = element.closest(NODE_SELECTOR);
    const nodeId = node && !node.closest('.pele-cluster, .cluster') ? nodeIdOf(node) : null;
    if (nodeId !== null && info.nodes[nodeId]) return { kind: 'node', id: nodeId, element: node };
    const edge = element.closest(EDGE_SELECTOR);
    const id = edge?.getAttribute('data-id');
    if (edge && info.edges[id]) return { kind: 'edge', id, element: edge.closest('.edgeLabel') ?? edge };
    return null;
  }

  /** Il viewport non deve spostare il diagramma quando si interagisce con l'editor. */
  function isInteractive(event) {
    if (!enabled) return false;
    if (bar.contains(event.target) || inline?.input === event.target) return true;
    return Boolean(targetOf(event.target));
  }

  /* -------------------------------------------------------- selezione */

  function select(target, additive) {
    if (!target) { selection = []; refresh(); return; }
    const item = { kind: target.kind, id: target.id };
    const has = selection.some(s => s.kind === item.kind && s.id === item.id);
    if (additive && item.kind === 'node' && selection.every(s => s.kind === 'node')) {
      selection = has ? selection.filter(s => s.id !== item.id) : [...selection, item].slice(-2);
    } else selection = [item];
    refresh();
  }

  stage.addEventListener('click', event => {
    if (!enabled || bar.contains(event.target) || inline?.input === event.target) return;
    if (event.detail > 1) return;
    select(targetOf(event.target), event.shiftKey || event.metaKey || event.ctrlKey);
  });
  stage.addEventListener('dblclick', event => {
    const target = targetOf(event.target);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    selection = [{ kind: target.kind, id: target.id }];
    refresh();
    editLabel();
  }, true);

  /* ----------------------------------------------- etichette in linea */

  function editLabel() {
    const [item] = selection;
    if (!item || selection.length !== 1 || busy) return;
    const element = elementsFor(item)[0];
    const current = item.kind === 'node' ? info.nodes[item.id].label : info.edges[item.id].label;
    if (item.kind === 'node' && info.nodes[item.id].metadata) { toast(t('editMetadataNode')); return; }
    closeInline(false);
    const input = document.createElement('input');
    input.className = 'mv-inline';
    input.value = current;
    input.setAttribute('aria-label', t('editLabel'));
    input.spellcheck = false;
    const box = (element ?? canvas).getBoundingClientRect();
    const frame = stage.getBoundingClientRect();
    const width = Math.min(320, Math.max(140, box.width + 24));
    input.style.left = `${Math.max(4, Math.min(frame.width - width - 4, box.left - frame.left + box.width / 2 - width / 2))}px`;
    input.style.top = `${Math.max(4, Math.min(frame.height - 34, box.top - frame.top + box.height / 2 - 15))}px`;
    input.style.width = `${width}px`;
    stage.append(input);
    inline = { input, item, initial: current };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); closeInline(true); }
      else if (event.key === 'Escape') { event.preventDefault(); closeInline(false); stage.focus(); }
    });
    input.addEventListener('blur', () => closeInline(true));
    input.addEventListener('pointerdown', event => event.stopPropagation());
    input.focus();
    input.select();
  }

  function closeInline(commit) {
    if (!inline) return;
    const { input, item, initial } = inline;
    inline = null;
    const value = input.value;
    input.remove();
    if (!commit || value === initial) return;
    if (item.kind === 'node') {
      if (!value.trim()) return;
      run({ type: 'renameNode', id: item.id, label: value });
    } else run({ type: 'setEdgeLabel', id: item.id, label: value });
  }

  /* --------------------------------------------------- operazioni */

  async function run(operation) {
    if (busy) return;
    const source = getSource();
    let result;
    try {
      result = applyOperation(source, operation);
    } catch (error) {
      toast(messageFor(error));
      return;
    }
    if (!result.edits.length) return;
    busy = true;
    // Impostata prima: il render del nuovo sorgente può arrivare prima della risposta dell'host.
    pendingSelection = result.selection;
    if (!result.selection) selection = [];
    drawBar();
    try {
      await host.apply({ text: source, edits: result.edits, next: result.text });
    } catch (error) {
      pendingSelection = null;
      toast(messageFor(error));
    } finally {
      busy = false;
      drawBar();
    }
  }

  function messageFor(error) {
    const code = error instanceof EditError || error?.code ? error.code : null;
    const known = {
      'metadata-node': 'editMetadataNode',
      'multi-node-edge': 'editMultiNodeEdge',
      'conflict': 'editConflict',
      'empty-label': 'editEmptyLabel',
    };
    if (known[code]) return t(known[code]);
    if (code === 'unsupported-syntax') return t('editUnsupportedSyntax', { line: error.line ?? '?' });
    if (code === 'not-flowchart') return t('editUnsupportedDiagram', { diagram: error.diagram || '?' });
    return t('editFailed', { error: error?.message ?? String(error) });
  }

  const selectedNodes = () => selection.filter(s => s.kind === 'node').map(s => s.id);
  const actions = {
    label: () => editLabel(),
    addNode: () => run({ type: 'addNode', label: t('newNode') }),
    addConnected: () => run({ type: 'addConnectedNode', from: selection[0].id, label: t('newNode') }),
    connect: () => { const [from, to] = selectedNodes(); run({ type: 'connectNodes', from, to }); },
    reverse: () => run({ type: 'reverseEdge', id: selection[0].id }),
    delete: () => {
      const [item] = selection;
      if (!item || selection.length !== 1) return;
      run(item.kind === 'node' ? { type: 'deleteNode', id: item.id } : { type: 'deleteEdge', id: item.id });
    },
    undo: () => host.undo(),
    redo: () => host.redo(),
  };

  /* ------------------------------------------------------- barra */

  function button(action, key, icon) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'btn';
    element.dataset.editAction = action;
    element.disabled = busy;
    element.title = t(key);
    element.setAttribute('aria-label', t(key));
    if (icon) {
      element.classList.add('icon');
      element.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`;
    } else element.textContent = t(key);
    return element;
  }

  const ICONS = {
    undo: '<path d="M9 14 4 9l5-5"></path><path d="M4 9h10a6 6 0 0 1 0 12h-3"></path>',
    redo: '<path d="m15 14 5-5-5-5"></path><path d="M20 9H10a6 6 0 0 0 0 12h3"></path>',
    delete: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"></path>',
  };

  function drawBar() {
    bar.hidden = !enabled;
    if (!enabled) return;
    const items = [];
    const note = text => Object.assign(document.createElement('span'), { className: 'edit-note', textContent: text });
    if (!info.editable) {
      const reason = info.reason === 'not-flowchart' ? t('editUnsupportedDiagram', { diagram: info.diagram })
        : info.reason === 'unsupported-syntax' ? t('editUnsupportedSyntax', { line: info.line })
        : info.reason === 'read-only' ? t('editReadOnlyFile')
        : t('editEmpty');
      items.push(note(reason));
    } else if (!selection.length) {
      items.push(note(t('editHint')), button('addNode', 'addNode'));
    } else if (selection.length === 2) {
      const [from, to] = selectedNodes();
      const connect = button('connect', 'connectNodes');
      const name = id => { const label = info.nodes[id].label.replace(/<br\s*\/?>/gi, ' '); return label.length > 24 ? `${label.slice(0, 23)}…` : label; };
      connect.textContent = `${t('connectNodes')}: ${name(from)} → ${name(to)}`;
      items.push(connect);
    } else if (selection[0].kind === 'node') {
      const id = selection[0].id;
      const shape = document.createElement('select');
      shape.className = 'btn';
      shape.title = t('nodeShape');
      shape.setAttribute('aria-label', t('nodeShape'));
      shape.disabled = busy || info.nodes[id].metadata;
      for (const name of SHAPE_MENU) shape.append(new Option(t(`shape_${name}`), name, false, info.nodes[id].shape === name));
      shape.onchange = () => run({ type: 'setNodeShape', id, shape: shape.value });
      items.push(button('label', 'editLabel'), button('addConnected', 'addConnectedNode'), shape, button('delete', 'deleteNode', ICONS.delete));
    } else {
      items.push(button('label', 'editLabel'), button('reverse', 'reverseEdge'), button('delete', 'deleteEdge', ICONS.delete));
    }
    const history = document.createElement('span');
    history.className = 'edit-history';
    history.append(button('undo', 'undo', ICONS.undo), button('redo', 'redo', ICONS.redo));
    bar.replaceChildren(...items, history);
  }

  bar.addEventListener('click', event => {
    // La barra si ridisegna durante l'azione: il clic non deve arrivare allo stage.
    event.stopPropagation();
    const action = event.target.closest('[data-edit-action]')?.dataset.editAction;
    if (action && !busy) actions[action]();
  });
  bar.addEventListener('pointerdown', event => event.stopPropagation());
  /** Due modalità: sola lettura (pan, zoom ed export come prima) e modifica. */
  switcher.addEventListener('click', event => {
    const mode = event.target.closest('[data-mode]')?.dataset.mode;
    if (mode && (mode === 'edit') !== enabled) setEnabled(mode === 'edit', { user: true });
  });
  switcher.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    setEnabled(!enabled, { user: true });
    switcher.querySelector(`[data-mode="${enabled ? 'edit' : 'read'}"]`).focus();
  });

  /** Scorciatoie attive solo in modalità Modifica e fuori dai campi di testo. */
  function handleKey(event) {
    if (!enabled || event.target.matches?.('input, select, textarea')) return false;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && key === 'z') { event.preventDefault(); event.shiftKey ? actions.redo() : actions.undo(); return true; }
    if (mod && key === 'y') { event.preventDefault(); actions.redo(); return true; }
    if (mod || !info.editable) return false;
    if ((event.key === 'Delete' || event.key === 'Backspace') && selection.length === 1) { event.preventDefault(); actions.delete(); return true; }
    if ((event.key === 'Enter' || event.key === 'F2') && selection.length === 1) { event.preventDefault(); editLabel(); return true; }
    if (event.key === 'Escape' && selection.length) { selection = []; refresh(); return true; }
    return false;
  }

  return {
    refresh,
    messageFor,
    isInteractive,
    handleKey,
    setEnabled,
    get enabled() { return enabled; },
    /** L'host può rendere il file non modificabile (es. file trascinato nel browser). */
    setReadOnly(readOnly) { host.readOnly = readOnly; refresh(); },
  };
}
