/* Modalità Modifica: operazioni sull'anteprima tradotte in patch del sorgente.
 *
 * Mermaid non memorizza coordinate: il layout viene sempre ricalcolato. Qui
 * quindi non si trascinano nodi in posizioni libere: si rinominano, si creano,
 * si collegano e si stilizzano, e ogni azione diventa una sostituzione minima
 * nel testo (public/editing). L'host decide come applicarla: WorkspaceEdit in
 * VS Code, scrittura sicura via server nel browser.
 *
 * L'interazione segue gli editor di diagrammi: barra contestuale accanto alla
 * selezione, maniglie "+" per creare e collegare, rinomina sopra il nodo,
 * tastiera da mind map e continuità della vista dopo ogni relayout.
 */

import { applyOperation, applyOperations, describeFlowchart, parseFlowchart, locateInFlowchart, EditError, DIRECTIONS } from './editing/patch.js';
import { plainLabel } from './editing/label.js';
import { t } from './i18n.js';
import {
  nodeElements, elementsFor, targetOf, addHitAreas, boxIn, unionBox, nodePositions,
  renderedDirection, nearestInDirection, labelElement, shapeFill,
} from './visual-editor/dom.js';
import { anchorShift, animateRelayout } from './visual-editor/motion.js';
import { createLabelEditor } from './visual-editor/label-editor.js';
import {
  ICONS, DIRECTION_ICONS, svgIcon, iconButton, textButton, pickerGrid, modifierKey,
  shapeItems, edgeTypeItems, colorItems, helpRows,
} from './visual-editor/controls.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const CREATE_OPERATIONS = new Set(['addNode', 'addConnectedNode', 'addParentNode', 'addSiblingNode', 'insertNodeOnEdge']);
/** Larghezza a cui i motori mandano a capo un'etichetta, relativa al carattere. */
const WRAP_EM = 13;
const ROUND_SHAPES = new Set(['diamond', 'circle', 'double-circle', 'hexagon']);

/** Ruolo di ogni lato del nodo rispetto alla direzione del flusso. */
const SIDES = {
  TB: { bottom: 'child', top: 'parent', left: 'sibling', right: 'sibling' },
  BT: { top: 'child', bottom: 'parent', left: 'sibling', right: 'sibling' },
  LR: { right: 'child', left: 'parent', top: 'sibling', bottom: 'sibling' },
  RL: { left: 'child', right: 'parent', top: 'sibling', bottom: 'sibling' },
};

export function createVisualEditor({ stage, canvas, switcher, bar, getSource, host, toast, onModeChange, viewport, onReveal = () => {}, rendersCode = () => true }) {
  let enabled = false;
  let info = { editable: false };
  let selection = [];          // [{ kind: 'node' | 'edge', id }]
  let pending = null;          // esito atteso di un'operazione: { expected, base, selection, rename }
  let pendingRename = false;   // dopo una creazione si apre subito la rinomina
  let pendingAnchors = null;   // nodi da tenere fermi nel prossimo relayout
  let busy = false;
  let inline = null;
  let popover = null;          // 'shape' | 'color' | 'edgeType'
  let linked = null;           // elemento sotto il cursore dell'editor (VS Code)
  let positions = null;        // posizioni dei nodi all'ultimo render
  let lastSource = null;
  let lastReveal = '';
  let drag = null;

  /* Sovrapposizioni: barra contestuale, maniglie, aiuto, avvisi. */
  const overlay = document.createElement('div');
  overlay.className = 'mv-overlay';
  overlay.hidden = true;
  const float = document.createElement('div');
  float.className = 'mv-float';
  float.setAttribute('role', 'toolbar');
  const handles = document.createElement('div');
  handles.className = 'mv-handles';
  const help = document.createElement('div');
  help.className = 'mv-help';
  help.hidden = true;
  help.setAttribute('role', 'dialog');
  const notice = document.createElement('div');
  notice.className = 'mv-notice';
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  line.setAttribute('class', 'mv-drag-line');
  line.innerHTML = '<line></line>';
  overlay.append(line, handles, float, help, notice);
  stage.append(overlay);
  // Lo stage non scorre mai: il focus su un controllo vicino al bordo non deve spostarlo.
  stage.addEventListener('scroll', () => { stage.scrollTop = 0; stage.scrollLeft = 0; });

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
    if (!enabled) { closeInline(false); selection = []; linked = null; popover = null; help.hidden = true; positions = null; }
    refresh();
    // La barra di modifica occupa la parte alta: una vista adattata le lascia posto.
    if (user && viewport.framing === 'fit') viewport.fit();
    if (user) onModeChange?.(enabled);
  }

  /** Da chiamare dopo ogni render e a ogni cambio del sorgente. */
  function refresh() {
    describe();
    canvas.querySelectorAll('.mv-hit').forEach(el => el.remove());
    canvas.querySelectorAll('.mv-selected, .mv-linked, .mv-drop').forEach(el => el.classList.remove('mv-selected', 'mv-linked', 'mv-drop'));
    const source = getSource();
    // Un cambio di direzione ruota tutto il layout: si riadatta la vista invece di ancorarla.
    const refit = Boolean(pending?.fit && source === pending.expected);
    if (enabled && info.editable) {
      const scale = viewport.scale;
      const after = nodePositions(canvas, scale);
      if (positions && lastSource !== null && source !== lastSource && !refit) {
        const anchors = [...(pendingAnchors ?? []), ...selection.filter(s => s.kind === 'node').map(s => s.id)];
        const shift = anchorShift(positions, after, anchors, scale);
        viewport.shiftBy(shift.dx, shift.dy);
        animateRelayout({ canvas, elements: nodeElements(canvas), before: positions, after, shift });
      }
      positions = after;
    }
    lastSource = source;
    pendingAnchors = null;
    // La selezione attesa vale solo per il testo prodotto dall'operazione: un render
    // intermedio (es. di un'operazione precedente) non deve consumarla.
    if (pending && info.editable && source === pending.expected) {
      selection = pending.selection ? resolveSelection(pending.selection) : pending.keep ? selection : [];
      pendingRename = pending.rename;
      pending = null;
      if (refit) { viewport.fit(); positions = nodePositions(canvas, viewport.scale); }
    } else if (pending && source !== pending.base) pending = null;
    selection = selection.filter(item => item.kind === 'node' ? info.nodes?.[item.id] : info.edges?.[item.id]);
    if (linked && !(linked.kind === 'node' ? info.nodes?.[linked.id] : info.edges?.[linked.id])) linked = null;
    if (enabled && info.editable) {
      addHitAreas(canvas);
      for (const item of selection) elementsFor(canvas, item).forEach(el => el.classList.add('mv-selected'));
      if (linked) elementsFor(canvas, linked).forEach(el => el.classList.add('mv-linked'));
    }
    overlay.hidden = !enabled;
    drawBar();
    drawFloat();
    syncReveal();
    if (pendingRename && selection.length === 1) {
      // Il nodo nuovo può non essere ancora disegnato: si riprova al render successivo.
      if (elementsFor(canvas, selection[0]).length) {
        pendingRename = false;
        ensureVisible(selection[0]);
        editLabel({ fresh: true });
      }
    } else pendingRename = false;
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

  /** In VS Code la selezione evidenzia e mostra la sua riga nel sorgente. */
  function syncReveal() {
    const item = enabled && info.editable && selection.length === 1 ? selection[0] : null;
    const range = item ? (item.kind === 'node' ? info.nodes[item.id].range : info.edges[item.id].range) : null;
    const key = range ? `${range.start}:${range.end}` : '';
    if (key === lastReveal) return;
    lastReveal = key;
    onReveal(range);
  }

  /** Il cursore dell'editor evidenzia l'elemento corrispondente nell'anteprima. */
  function highlightOffset(offset) {
    if (!enabled || !info.editable || !Number.isInteger(offset)) return;
    const found = locateInFlowchart(getSource(), offset);
    if (found?.kind === linked?.kind && found?.id === linked?.id) return;
    canvas.querySelectorAll('.mv-linked').forEach(el => el.classList.remove('mv-linked'));
    linked = found;
    if (linked) elementsFor(canvas, linked).forEach(el => el.classList.add('mv-linked'));
  }

  /** Il viewport non deve spostare il diagramma quando si interagisce con l'editor. */
  function isInteractive(event) {
    if (!enabled) return false;
    if (bar.contains(event.target) || overlay.contains(event.target)) return true;
    return Boolean(targetOf(canvas, event.target, info));
  }

  /* -------------------------------------------------------- selezione */

  function setSelection(items, { reveal = false } = {}) {
    selection = items;
    popover = null;
    canvas.querySelectorAll('.mv-selected').forEach(el => el.classList.remove('mv-selected'));
    for (const item of selection) elementsFor(canvas, item).forEach(el => el.classList.add('mv-selected'));
    if (reveal && items[0]) ensureVisible(items[0]);
    drawBar();
    drawFloat();
    syncReveal();
  }

  function select(target, additive) {
    if (!target) { setSelection([]); return; }
    const item = { kind: target.kind, id: target.id };
    const has = selection.some(s => s.kind === item.kind && s.id === item.id);
    if (additive && item.kind === 'node' && selection.every(s => s.kind === 'node')) {
      setSelection(has ? selection.filter(s => s.id !== item.id) : [...selection, item]);
    } else setSelection([item]);
  }

  /** Porta l'elemento dentro lo stage se è fuori vista. */
  function ensureVisible(item) {
    const box = unionBox(stage, elementsFor(canvas, item));
    if (!box) return;
    const margin = 48;
    const dx = box.x < margin ? margin - box.x : box.x + box.width > stage.clientWidth - margin ? stage.clientWidth - margin - box.x - box.width : 0;
    const dy = box.y < margin + 40 ? margin + 40 - box.y : box.y + box.height > stage.clientHeight - margin ? stage.clientHeight - margin - box.y - box.height : 0;
    viewport.shiftBy(dx, dy);
  }

  stage.addEventListener('click', event => {
    if (!enabled || bar.contains(event.target) || overlay.contains(event.target) || inline?.element.contains(event.target)) return;
    if (event.detail > 1) return;
    select(targetOf(canvas, event.target, info), event.shiftKey || event.metaKey || event.ctrlKey);
  });
  stage.addEventListener('dblclick', event => {
    if (!enabled) return;
    const target = targetOf(canvas, event.target, info);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    setSelection([{ kind: target.kind, id: target.id }]);
    editLabel();
  }, true);

  /* ----------------------------------------------- rinomina in place */

  function editLabel({ fresh = false } = {}) {
    const [item] = selection;
    if (!item || selection.length !== 1 || busy) return;
    const node = item.kind === 'node' ? info.nodes[item.id] : null;
    if (node?.metadata) { pointNotice(item, t('editMetadataNode')); return; }
    const elements = elementsFor(canvas, item);
    if (!elements.length) return;
    closeInline(false);
    popover = null;
    // La barretta resta fuori dalla forma intera, anche quando il testo ne occupa una parte.
    const outline = node ? boxIn(stage, elements[0]) : null;
    const field = createLabelEditor({
      value: node ? node.label : info.edges[item.id].label, label: t('rename'), placeholder: node ? '' : t('edgeLabelPlaceholder'),
    });
    const { element } = field;
    const scale = viewport.scale;
    let box, size;
    if (node) {
      const shape = elements[0];
      box = boxIn(stage, shape);
      const label = labelElement(shape);
      const style = getComputedStyle(label);
      size = Math.max(11, (parseFloat(style.fontSize) || 16) * scale);
      element.style.fontFamily = style.fontFamily;
      const fill = shapeFill(shape);
      if (fill) element.style.background = fill;
      const color = style.fill && style.fill !== 'none' && !label.matches('div') ? style.fill : style.color;
      if (color) element.style.color = color;
      if (ROUND_SHAPES.has(node.shape)) {
        // Le forme senza lati dritti hanno il testo in un'area più stretta.
        const inset = box.width * 0.18;
        box = { ...box, x: box.x + inset, width: box.width - inset * 2 };
      }
    } else {
      const label = elements.find(el => el.matches('.edgeLabel, .pele-edge-label') && el.getBoundingClientRect().width > 0);
      box = label ? boxIn(stage, label) : unionBox(stage, elements);
      if (!label) box = { ...box, width: 0 };
      size = Math.max(11, 14 * scale);
    }
    // Largo almeno quanto il nodo; oltre la soglia dei motori il testo va a capo.
    const minWidth = Math.min(stage.clientWidth - 12, Math.max(node ? 80 : 120, box.width));
    Object.assign(element.style, {
      fontSize: `${size}px`, minWidth: `${minWidth}px`,
      maxWidth: `${Math.min(stage.clientWidth - 12, Math.max(minWidth, size * WRAP_EM + 16))}px`,
      maxHeight: `${stage.clientHeight - 60}px`,
    });
    const tools = drawFormatBar(field);
    overlay.append(element, tools);
    elements.forEach(el => el.classList.add('mv-editing'));
    inline = { field, element, tools, item, elements, initial: field.read() };
    drawFloat();
    // Cresce attorno al centro del nodo, in larghezza e in altezza, senza uscire dallo stage.
    const place = () => {
      const width = element.offsetWidth, height = element.offsetHeight;
      const left = clamp(box.cx - width / 2, 6, stage.clientWidth - width - 6);
      const top = clamp(box.cy - height / 2, 6, stage.clientHeight - height - 6);
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
      const above = Math.min(top, outline?.y ?? top) - tools.offsetHeight - 8;
      const below = Math.max(top + height, outline ? outline.y + outline.height : 0) + 8;
      tools.style.left = `${clamp(left + width / 2 - tools.offsetWidth / 2, 6, stage.clientWidth - tools.offsetWidth - 6)}px`;
      tools.style.top = `${above >= barBottom() ? above : Math.min(stage.clientHeight - tools.offsetHeight - 6, below)}px`;
    };
    element.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const command = !mod || event.altKey ? null
        : key === 'z' ? (event.shiftKey ? 'redo' : 'undo')
          : event.shiftKey ? null : { b: 'bold', i: 'italic', e: 'code', y: 'redo', a: 'selectAll' }[key];
      if (command) { event.preventDefault(); field.format(command); }
      else if (event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey || event.altKey) field.format('newline');
        else { closeInline(true); stage.focus(); }
      } else if (event.key === 'Escape') { event.preventDefault(); closeInline(false); stage.focus(); }
      else if (event.key === 'Tab') {
        event.preventDefault();
        if (item.kind !== 'node') return;
        // Come nelle mind map: Tab conferma e crea subito un figlio.
        Promise.resolve(closeInline(true)).then(() => create(event.shiftKey ? 'parent' : 'child', item.id));
      }
    });
    element.addEventListener('input', place);
    element.addEventListener('mv-change', () => { place(); syncFormatBar(); });
    element.addEventListener('blur', () => closeInline(true));
    element.addEventListener('pointerdown', event => event.stopPropagation());
    element.addEventListener('wheel', event => { if (element.scrollHeight > element.clientHeight) event.stopPropagation(); });
    place();
    field.selectAll();
    syncFormatBar();
  }

  /** Grassetto, corsivo, codice e a capo per chi non ricorda le scorciatoie. */
  function drawFormatBar(field) {
    const tools = document.createElement('div');
    tools.className = 'mv-format';
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', t('formatting'));
    const mod = modifierKey();
    const buttons = [
      ['bold', ICONS.bold, `${mod} B`], ['italic', ICONS.italic, `${mod} I`],
      // Pele disegna il codice come testo normale: il pulsante non mostrerebbe alcun effetto.
      ...(!rendersCode() ? [] : [['code', ICONS.code, `${mod} E`]]), ['newline', ICONS.newline, `⇧ ${t('help_enter')}`],
    ].map(([command, icon, shortcut]) => {
      const button = iconButton({ icon, label: t(`format_${command}`), shortcut, ...(command === 'newline' ? {} : { pressed: false }) });
      button.dataset.format = command;
      return button;
    });
    tools.append(...buttons, Object.assign(document.createElement('span'), { className: 'mv-hint', textContent: t('formatHint') }));
    // Il campo non deve perdere il focus: perderlo significa confermare.
    tools.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation(); });
    tools.addEventListener('mousedown', event => event.preventDefault());
    tools.addEventListener('click', event => {
      event.stopPropagation();
      const command = event.target.closest('[data-format]')?.dataset.format;
      if (command) field.format(command);
    });
    return tools;
  }

  function syncFormatBar() {
    if (!inline) return;
    const state = inline.field.state();
    for (const button of inline.tools.querySelectorAll('[aria-pressed]')) button.setAttribute('aria-pressed', String(state[button.dataset.format]));
  }
  document.addEventListener('selectionchange', syncFormatBar);

  function closeInline(commit) {
    if (!inline) return undefined;
    const { field, element, tools, item, elements, initial } = inline;
    inline = null;
    const value = field.read();
    element.remove();
    tools.remove();
    elements.forEach(el => el.classList.remove('mv-editing'));
    drawFloat();
    if (!commit || value === initial) return undefined;
    if (item.kind === 'node') {
      if (!value.trim()) return undefined;
      return run({ type: 'renameNode', id: item.id, label: value });
    }
    return run({ type: 'setEdgeLabel', id: item.id, label: value });
  }

  /* --------------------------------------------------- operazioni */

  /** Una o più operazioni, applicate e annullate dall'host in un solo passo. */
  async function run(operation, { anchors, fit = false, keep = fit } = {}) {
    if (busy) return;
    const source = getSource();
    let result;
    try {
      result = Array.isArray(operation) ? applyOperations(source, operation) : applyOperation(source, operation);
    } catch (error) {
      pointNotice(selection[0], messageFor(error));
      return;
    }
    if (!result.edits.length) return;
    busy = true;
    // Impostati prima: il render del nuovo sorgente può arrivare prima della risposta dell'host.
    pending = { expected: result.text, base: source, selection: keep ? null : result.selection, rename: CREATE_OPERATIONS.has(operation.type), fit, keep };
    pendingAnchors = anchors ?? selection.filter(s => s.kind === 'node').map(s => s.id);
    if (!result.selection && !keep) selection = [];
    popover = null;
    drawFloat();
    try {
      await host.apply({ text: source, edits: result.edits, next: result.text });
    } catch (error) {
      pending = null;
      pointNotice(selection[0], messageFor(error));
    } finally {
      busy = false;
      drawBar();
      drawFloat();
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

  /** Avviso accanto all'elemento interessato; senza elemento, il toast. */
  let noticeTimer;
  function pointNotice(item, message) {
    const box = item ? unionBox(stage, elementsFor(canvas, item)) : null;
    if (!box) { toast(message); return; }
    notice.textContent = message;
    notice.hidden = false;
    const width = Math.min(280, stage.clientWidth - 16);
    notice.style.maxWidth = `${width}px`;
    notice.style.left = `${Math.max(8, Math.min(stage.clientWidth - width - 8, box.cx - width / 2))}px`;
    notice.style.top = `${Math.min(stage.clientHeight - 48, box.y + box.height + 10)}px`;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 3500);
  }

  /** Crea un nodo rispetto a un altro: figlio, genitore o fratello. */
  function create(role, id) {
    const label = t('newNode');
    if (role === 'parent') return run({ type: 'addParentNode', to: id, label }, { anchors: [id] });
    if (role === 'sibling') return run({ type: 'addSiblingNode', of: id, label }, { anchors: [id] });
    return run({ type: 'addConnectedNode', from: id, label }, { anchors: [id] });
  }

  /** Stessa modifica su tutti i nodi selezionati, che restano selezionati. */
  function styleNodes(operation, accepts = () => true) {
    const ids = selectedNodes().filter(accepts);
    if (ids.length === 1) run(operation(ids[0]));
    else if (ids.length) run(ids.map(operation), { keep: true });
  }

  const selectedNodes = () => selection.filter(s => s.kind === 'node').map(s => s.id);
  const single = kind => (selection.length === 1 && selection[0].kind === kind ? selection[0].id : null);
  const actions = {
    rename: () => editLabel(),
    addNode: () => run({ type: 'addNode', label: t('newNode') }),
    child: () => single('node') !== null && create('child', single('node')),
    parent: () => single('node') !== null && create('parent', single('node')),
    sibling: () => single('node') !== null && create('sibling', single('node')),
    connect: () => { const [from, to] = selectedNodes(); if (to) run({ type: 'connectNodes', from, to }, { anchors: [from, to] }); },
    reverse: () => single('edge') && run({ type: 'reverseEdge', id: single('edge') }),
    delete: () => {
      const ids = selectedNodes(), edge = single('edge');
      if (edge) return void run({ type: 'deleteEdge', id: edge }, { anchors: [info.edges[edge].from, info.edges[edge].to] });
      if (!ids.length) return undefined;
      const anchors = ids.flatMap(id => [...info.nodes[id].incoming, ...info.nodes[id].outgoing]).filter(id => !ids.includes(id));
      return void run(ids.length === 1 ? { type: 'deleteNode', id: ids[0] } : ids.map(id => ({ type: 'deleteNode', id })), { anchors });
    },
    duplicate: () => single('node') !== null && run({ type: 'duplicateNode', id: single('node') }),
    insert: () => single('edge') && run({ type: 'insertNodeOnEdge', id: single('edge'), label: t('newNode') }, { anchors: [info.edges[single('edge')].from] }),
    selectAll: () => setSelection(Object.keys(info.nodes).map(id => ({ kind: 'node', id }))),
    shape: value => styleNodes(id => ({ type: 'setNodeShape', id, shape: value }), id => !info.nodes[id].metadata),
    color: value => styleNodes(id => ({ type: 'setNodeStyle', id, style: value })),
    edgeType: value => run({ type: 'setEdgeType', id: single('edge'), edgeType: value }),
    direction: value => run({ type: 'setDirection', direction: value }, { fit: true }),
    popover: value => { popover = popover === value ? null : value; drawFloat(); },
    help: () => toggleHelp(),
    undo: () => { pendingAnchors = selectedNodes(); host.undo(); },
    redo: () => { pendingAnchors = selectedNodes(); host.redo(); },
  };

  /* ------------------------------------------------- barra superiore */

  const barBottom = () => (bar.hidden ? 0 : bar.offsetTop + bar.offsetHeight + 6);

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
      items.push(Object.assign(document.createElement('span'), { className: 'edit-info', innerHTML: svgIcon(ICONS.info) }), note(reason));
    } else {
      if (!selection.length) items.push(note(t('editHintShort')));
      items.push(textButton({ action: 'addNode', label: t('addNode'), icon: ICONS.add, disabled: busy }));
      const group = document.createElement('span');
      group.className = 'edit-group';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', t('direction'));
      for (const direction of DIRECTIONS) {
        group.append(iconButton({ action: 'direction', value: direction, icon: DIRECTION_ICONS[direction], label: `${t('direction')}: ${t(`dir_${direction}`)}`, pressed: info.direction === direction, disabled: busy }));
      }
      items.push(group);
    }
    const history = document.createElement('span');
    history.className = 'edit-group';
    history.append(
      iconButton({ action: 'undo', icon: ICONS.undo, label: t('undo'), shortcut: '⌘/Ctrl Z' }),
      iconButton({ action: 'redo', icon: ICONS.redo, label: t('redo'), shortcut: '⇧ ⌘/Ctrl Z' }),
      iconButton({ action: 'help', icon: ICONS.help, label: t('shortcuts'), shortcut: '?', pressed: !help.hidden }),
    );
    bar.replaceChildren(...items, history);
  }

  /* ------------------------------------- barra contestuale e maniglie */

  function drawFloat() {
    float.replaceChildren();
    handles.replaceChildren();
    float.hidden = true;
    if (!enabled || !info.editable || !selection.length || inline || drag) return;
    const items = [];
    let picker = null;
    if (selection.length > 1) {
      const ids = selectedNodes(), [from, to] = ids;
      const name = id => { const label = plainLabel(info.nodes[id].label); return label.length > 18 ? `${label.slice(0, 17)}…` : label; };
      const connect = textButton({ action: 'connect', label: `${name(from)} → ${name(to)}`, icon: ICONS.connect, disabled: busy });
      connect.title = t('connectNodes');
      if (ids.length === 2) items.push(connect);
      else items.push(Object.assign(document.createElement('span'), { className: 'edit-note', textContent: t('nodesSelected', { count: ids.length }) }));
      items.push(
        iconButton({ action: 'popover', value: 'shape', icon: ICONS.shape, label: t('nodeShape'), pressed: popover === 'shape', disabled: busy }),
        iconButton({ action: 'popover', value: 'color', icon: ICONS.color, label: t('nodeColor'), pressed: popover === 'color', disabled: busy }),
        iconButton({ action: 'delete', icon: ICONS.delete, label: t('deleteNodes'), shortcut: t('help_del'), disabled: busy }),
      );
      // Una scelta è attiva solo se vale per tutti.
      const shared = key => (ids.every(id => info.nodes[id][key] === info.nodes[from][key]) ? info.nodes[from][key] : null);
      if (popover === 'shape') picker = pickerGrid({ action: 'shape', items: shapeItems(), current: shared('shape'), columns: 7 });
      if (popover === 'color') picker = pickerGrid({ action: 'color', items: colorItems(), current: shared('style'), columns: 8 });
    } else if (selection[0].kind === 'node') {
      const node = info.nodes[selection[0].id];
      const locked = node.metadata;
      items.push(
        iconButton({ action: 'rename', icon: ICONS.rename, label: t('rename'), shortcut: 'F2', disabled: busy || locked }),
        iconButton({ action: 'popover', value: 'shape', icon: ICONS.shape, label: t('nodeShape'), pressed: popover === 'shape', disabled: busy || locked }),
        iconButton({ action: 'popover', value: 'color', icon: ICONS.color, label: t('nodeColor'), pressed: popover === 'color', disabled: busy }),
        iconButton({ action: 'child', icon: ICONS.child, label: t('addChild'), shortcut: 'Tab', disabled: busy }),
        iconButton({ action: 'duplicate', icon: ICONS.duplicate, label: t('duplicateNode'), shortcut: `${modifierKey()} D`, disabled: busy || locked }),
        iconButton({ action: 'delete', icon: ICONS.delete, label: t('deleteNode'), shortcut: t('help_del'), disabled: busy }),
      );
      if (locked) items.push(badge(t('editMetadataNode')));
      if (popover === 'shape') picker = pickerGrid({ action: 'shape', items: shapeItems(), current: node.shape, columns: 7 });
      if (popover === 'color') picker = pickerGrid({ action: 'color', items: colorItems(), current: node.style, columns: 8 });
      if (!busy) drawHandles(selection[0].id);
    } else {
      const edge = info.edges[selection[0].id];
      items.push(
        iconButton({ action: 'rename', icon: ICONS.rename, label: t('editLabel'), shortcut: 'F2', disabled: busy }),
        iconButton({ action: 'popover', value: 'edgeType', icon: ICONS.connect, label: t('edgeType'), pressed: popover === 'edgeType', disabled: busy }),
        iconButton({ action: 'insert', icon: ICONS.add, label: t('insertNode'), disabled: busy || edge.shared }),
        iconButton({ action: 'reverse', icon: ICONS.reverse, label: t('reverseEdge'), disabled: busy || edge.shared }),
        iconButton({ action: 'delete', icon: ICONS.delete, label: t('deleteEdge'), shortcut: t('help_del'), disabled: busy }),
      );
      if (edge.shared) items.push(badge(t('editMultiNodeEdge')));
      if (popover === 'edgeType') picker = pickerGrid({ action: 'edgeType', items: edgeTypeItems(), current: edge.type, columns: 6 });
    }
    const row = document.createElement('div');
    row.className = 'mv-float-row';
    row.append(...items);
    float.append(row);
    if (picker) float.append(picker);
    float.hidden = false;
    positionFloat();
  }

  /** Avviso permanente sull'elemento: cosa non si può fare qui e perché. */
  function badge(text) {
    const element = document.createElement('span');
    element.className = 'mv-badge';
    element.title = text;
    element.setAttribute('aria-label', text);
    element.innerHTML = `${svgIcon(ICONS.info)}<span>${t('editInSource')}</span>`;
    return element;
  }

  function drawHandles(id) {
    const direction = renderedDirection(positions ?? nodePositions(canvas, viewport.scale), info);
    for (const [side, role] of Object.entries(SIDES[direction])) {
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = `mv-handle ${side}`;
      handle.dataset.side = side;
      handle.dataset.role = role;
      handle.dataset.node = id;
      const label = t({ child: 'addChild', parent: 'addParent', sibling: 'addSibling' }[role]);
      const shortcut = { child: 'Tab', parent: '⇧ Tab', sibling: t('help_enter') }[role];
      handle.title = `${label} (${shortcut}) · ${t('handleHint')}`;
      handle.setAttribute('aria-label', label);
      handle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4v8M4 8h8"></path></svg>';
      handles.append(handle);
    }
  }

  /** Riposiziona barra e maniglie (anche durante pan e zoom). */
  function positionFloat() {
    if (!enabled || !selection.length) return;
    const box = unionBox(stage, selection.flatMap(item => elementsFor(canvas, item)));
    const visible = box && box.x + box.width > 0 && box.y + box.height > 0 && box.x < stage.clientWidth && box.y < stage.clientHeight;
    float.style.visibility = visible ? '' : 'hidden';
    handles.style.visibility = visible ? '' : 'hidden';
    if (!visible) return;
    const width = float.offsetWidth, height = float.offsetHeight;
    const gap = 14, clear = gap + 18;
    // La barra va sul lato perpendicolare al flusso, così genitore e figli restano visibili.
    const vertical = /^(TB|BT)$/.test(renderedDirection(positions ?? new Map(), info));
    let left, top;
    const right = box.x + box.width + clear, before = box.x - clear - width;
    if (vertical && selection.length === 1 && (right + width <= stage.clientWidth - 6 || before >= 6)) {
      left = right + width <= stage.clientWidth - 6 ? right : before;
      top = box.cy - height / 2;
    } else {
      left = box.cx - width / 2;
      top = box.y - height - clear;
      if (top < 52) top = box.y + box.height + clear;
    }
    float.style.left = `${Math.max(6, Math.min(stage.clientWidth - width - 6, left))}px`;
    float.style.top = `${Math.max(52, Math.min(stage.clientHeight - height - 6, top))}px`;
    // Una maniglia sopra l'etichetta di un arco la nasconde: scorre lungo il lato.
    const labels = [...canvas.querySelectorAll('.pele-edge-label, .edgeLabel')].map(el => boxIn(stage, el)).filter(b => b.width && b.height);
    const free = (x, y) => !labels.some(b => x > b.x - 12 && x < b.x + b.width + 12 && y > b.y - 12 && y < b.y + b.height + 12);
    for (const handle of handles.children) {
      const side = handle.dataset.side;
      let x = side === 'left' ? box.x - gap : side === 'right' ? box.x + box.width + gap : box.cx;
      let y = side === 'top' ? box.y - gap : side === 'bottom' ? box.y + box.height + gap : box.cy;
      const along = side === 'top' || side === 'bottom' ? [1, 0] : [0, 1];
      const offset = [0, 26, -26, 40, -40].find(d => free(x + along[0] * d, y + along[1] * d)) ?? 0;
      x += along[0] * offset; y += along[1] * offset;
      handle.style.left = `${x}px`;
      handle.style.top = `${y}px`;
    }
  }

  /* Le maniglie: clic = nuovo nodo, trascinamento = collegamento o nuovo nodo. */
  handles.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.mv-handle');
    if (!handle || busy || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    handle.setPointerCapture(event.pointerId);
    const frame = stage.getBoundingClientRect();
    const start = handle.getBoundingClientRect();
    drag = {
      handle, id: handle.dataset.node, role: handle.dataset.role, target: null, moved: false,
      x0: start.left + start.width / 2 - frame.left, y0: start.top + start.height / 2 - frame.top, px: event.clientX, py: event.clientY,
    };
  });
  handles.addEventListener('pointermove', event => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.px, event.clientY - drag.py) < 5) return;
    if (!drag.moved) { drag.moved = true; float.hidden = true; stage.classList.add('mv-dragging'); }
    const frame = stage.getBoundingClientRect();
    const segment = line.firstChild;
    segment.setAttribute('x1', drag.x0); segment.setAttribute('y1', drag.y0);
    segment.setAttribute('x2', event.clientX - frame.left); segment.setAttribute('y2', event.clientY - frame.top);
    line.classList.add('active');
    const under = document.elementsFromPoint(event.clientX, event.clientY).find(el => canvas.contains(el));
    const target = under ? targetOf(canvas, under, info) : null;
    const id = target?.kind === 'node' && target.id !== drag.id ? target.id : null;
    if (id !== drag.target) {
      canvas.querySelectorAll('.mv-drop').forEach(el => el.classList.remove('mv-drop'));
      drag.target = id;
      if (id) elementsFor(canvas, { kind: 'node', id }).forEach(el => el.classList.add('mv-drop'));
    }
  });
  const endDrag = event => {
    if (!drag) return;
    const { id, role, target, moved } = drag;
    drag = null;
    line.classList.remove('active');
    stage.classList.remove('mv-dragging');
    canvas.querySelectorAll('.mv-drop').forEach(el => el.classList.remove('mv-drop'));
    if (event.type === 'pointercancel') { drawFloat(); return; }
    if (moved && target) {
      // Il verso segue la maniglia: dal lato del genitore l'arco entra nel nodo.
      const [from, to] = role === 'parent' ? [target, id] : [id, target];
      run({ type: 'connectNodes', from, to }, { anchors: [id, target] });
    } else create(role, id);
  };
  handles.addEventListener('pointerup', endDrag);
  handles.addEventListener('pointercancel', endDrag);

  /* ------------------------------------------------------- aiuto */

  function toggleHelp(force) {
    help.hidden = force === undefined ? !help.hidden : !force;
    if (!help.hidden) {
      const title = Object.assign(document.createElement('strong'), { textContent: t('shortcuts') });
      const close = iconButton({ action: 'help', icon: ICONS.close, label: t('close'), shortcut: 'Esc' });
      const header = document.createElement('header');
      header.append(title, close);
      const list = document.createElement('dl');
      for (const [what, keys] of helpRows()) {
        list.append(Object.assign(document.createElement('dt'), { textContent: what }), Object.assign(document.createElement('dd'), { textContent: keys }));
      }
      const footer = Object.assign(document.createElement('p'), { textContent: t('helpLayout') });
      help.replaceChildren(header, list, footer);
    }
    drawBar();
  }

  /* --------------------------------------------------- eventi comuni */

  const onAction = event => {
    // Barre e pannelli si ridisegnano durante l'azione: il clic non deve arrivare allo stage.
    event.stopPropagation();
    const button = event.target.closest('[data-edit-action]');
    if (!button || button.disabled || (busy && button.dataset.editAction !== 'help')) return;
    actions[button.dataset.editAction]?.(button.dataset.value);
  };
  for (const element of [bar, float, help]) {
    element.addEventListener('click', onAction);
    element.addEventListener('pointerdown', event => event.stopPropagation());
  }
  overlay.addEventListener('dblclick', event => event.stopPropagation());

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
    if (!enabled || event.target.matches?.('input, select, textarea, [contenteditable]') || event.target.closest?.('[role="radiogroup"]')) return false;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && key === 'z') { event.preventDefault(); event.shiftKey ? actions.redo() : actions.undo(); return true; }
    if (mod && key === 'y') { event.preventDefault(); actions.redo(); return true; }
    if (mod && key === 'd' && single('node') !== null) { event.preventDefault(); actions.duplicate(); return true; }
    if (mod && key === 'a' && info.editable) { event.preventDefault(); actions.selectAll(); return true; }
    if (mod || event.altKey) return false;
    if (event.key === '?') { event.preventDefault(); toggleHelp(); return true; }
    if (event.key === 'Escape') {
      if (!help.hidden) { toggleHelp(false); return true; }
      if (popover) { popover = null; drawFloat(); return true; }
      if (selection.length) { setSelection([]); return true; }
      return false;
    }
    if (!info.editable) return false;
    const node = single('node'), edge = single('edge');
    if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      const map = nodePositions(canvas, viewport.scale);
      let next;
      if (node) next = nearestInDirection(map, node, event.key);
      else {
        // Senza selezione si parte dal nodo più vicino al centro della vista.
        const frame = canvas.getBoundingClientRect(), k = viewport.scale;
        const cx = (stage.clientWidth / 2 - (frame.left - stage.getBoundingClientRect().left)) / k;
        const cy = (stage.clientHeight / 2 - (frame.top - stage.getBoundingClientRect().top)) / k;
        next = [...map].sort(([, a], [, b]) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))[0]?.[0];
      }
      if (next) setSelection([{ kind: 'node', id: next }], { reveal: true });
      return true;
    }
    if (event.key === 'Tab' && node) { event.preventDefault(); event.shiftKey ? actions.parent() : actions.child(); return true; }
    if (event.key === 'Enter' && node) { event.preventDefault(); actions.sibling(); return true; }
    if ((event.key === 'Enter' && edge) || event.key === 'F2') { event.preventDefault(); editLabel(); return true; }
    if ((event.key === 'Enter') && selection.length === 2) { event.preventDefault(); actions.connect(); return true; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selection.length) { event.preventDefault(); actions.delete(); return true; }
    return false;
  }

  return {
    refresh,
    messageFor,
    isInteractive,
    handleKey,
    setEnabled,
    highlightOffset,
    /** Pan e zoom spostano anche barra contestuale e maniglie. */
    onViewChange() { if (enabled && selection.length && !drag) positionFloat(); if (inline) closeInline(true); },
    /** Un altro file: niente animazioni tra diagrammi diversi. */
    resetMotion() { positions = null; lastSource = null; selection = []; linked = null; },
    /** Spazio in alto coperto dalla barra di modifica. */
    get insetTop() { return enabled ? barBottom() : 0; },
    get enabled() { return enabled; },
    /** L'host può rendere il file non modificabile (es. file trascinato nel browser). */
    setReadOnly(readOnly) { host.readOnly = readOnly; refresh(); },
  };
}
