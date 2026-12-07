/* Dal diagramma disegnato agli id del sorgente, e geometria per l'interfaccia.
 *
 * Pele scrive l'id in `data-id` su nodi e archi. Mermaid lo scrive in `data-id`
 * solo sugli archi; i nodi hanno `id="<svg>-flowchart-<id>-<n>"`.
 */

export const NODE_SELECTOR = '.pele-node[data-id], g.node[id]';
export const EDGE_SELECTOR = '.pele-edge[data-id], .pele-edge-label[data-id], path[data-edge][data-id], .edgeLabel [data-id]';
export const EDGE_PATHS = '.pele-edge > path:not(.pele-marker, .mv-hit), path[data-edge][data-id]:not(.mv-hit)';
const SVG_NS = 'http://www.w3.org/2000/svg';

export function nodeIdOf(element) {
  if (element.hasAttribute('data-id')) return element.getAttribute('data-id');
  const prefix = `${element.ownerSVGElement?.id ?? ''}-flowchart-`;
  return element.id.startsWith(prefix) ? element.id.slice(prefix.length).replace(/-\d+$/, '') : null;
}

export function nodeElements(canvas) {
  const map = new Map();
  for (const element of canvas.querySelectorAll(NODE_SELECTOR)) {
    if (element.closest('.pele-cluster, .cluster')) continue;
    const id = nodeIdOf(element);
    if (id !== null && !map.has(id)) map.set(id, element);
  }
  return map;
}

export function elementsFor(canvas, { kind, id }) {
  if (kind === 'node') return [...canvas.querySelectorAll(NODE_SELECTOR)].filter(el => nodeIdOf(el) === id);
  return [...canvas.querySelectorAll(EDGE_SELECTOR)].filter(el => el.getAttribute('data-id') === id)
    .map(el => el.closest('.edgeLabel') ?? el);
}

/** Nodo o arco sotto un elemento del diagramma; i sottografi restano esclusi. */
export function targetOf(canvas, element, info) {
  if (!info.editable || !(element instanceof Element) || !canvas.contains(element)) return null;
  const node = element.closest(NODE_SELECTOR);
  const nodeId = node && !node.closest('.pele-cluster, .cluster') ? nodeIdOf(node) : null;
  if (nodeId !== null && info.nodes[nodeId]) return { kind: 'node', id: nodeId, element: node };
  const edge = element.closest(EDGE_SELECTOR);
  const id = edge?.getAttribute('data-id');
  if (edge && info.edges[id]) return { kind: 'edge', id, element: edge.closest('.edgeLabel') ?? edge };
  return null;
}

/** Gli archi sono linee sottili: un tracciato trasparente più largo li rende cliccabili. */
export function addHitAreas(canvas) {
  for (const path of canvas.querySelectorAll(EDGE_PATHS)) {
    const hit = document.createElementNS(SVG_NS, 'path');
    hit.setAttribute('d', path.getAttribute('d') || '');
    hit.setAttribute('class', 'mv-hit');
    if (path.hasAttribute('data-edge')) { hit.setAttribute('data-edge', 'true'); hit.setAttribute('data-id', path.getAttribute('data-id')); }
    if (path.getAttribute('transform')) hit.setAttribute('transform', path.getAttribute('transform'));
    path.after(hit);
  }
}

/** Rettangolo di un elemento in coordinate dello stage. */
export function boxIn(stage, element) {
  const frame = stage.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return { x: box.left - frame.left, y: box.top - frame.top, width: box.width, height: box.height,
    cx: box.left - frame.left + box.width / 2, cy: box.top - frame.top + box.height / 2 };
}

/** Rettangolo unito di più elementi (un arco è linea + etichetta). */
export function unionBox(stage, elements) {
  const boxes = elements.map(el => boxIn(stage, el)).filter(b => b.width || b.height);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  const right = Math.max(...boxes.map(b => b.x + b.width)), bottom = Math.max(...boxes.map(b => b.y + b.height));
  return { x, y, width: right - x, height: bottom - y, cx: (x + right) / 2, cy: (y + bottom) / 2 };
}

/** Centri dei nodi nel sistema del canvas (indipendente da pan e zoom). */
export function nodePositions(canvas, scale) {
  const origin = canvas.getBoundingClientRect();
  const positions = new Map();
  for (const [id, element] of nodeElements(canvas)) {
    const box = element.getBoundingClientRect();
    positions.set(id, { x: (box.left - origin.left + box.width / 2) / scale, y: (box.top - origin.top + box.height / 2) / scale });
  }
  return positions;
}

/**
 * Direzione come appare: Pele in modalità responsive può ruotare il layout,
 * quindi la si ricava dalla posizione dei nodi collegati, non dal sorgente.
 */
export function renderedDirection(positions, info) {
  let vertical = 0, horizontal = 0, down = 0, right = 0;
  for (const edge of Object.values(info.edges ?? {})) {
    const a = positions.get(edge.from), b = positions.get(edge.to);
    if (!a || !b || edge.from === edge.to) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.abs(dy) >= Math.abs(dx)) { vertical++; down += Math.sign(dy); }
    else { horizontal++; right += Math.sign(dx); }
  }
  if (!vertical && !horizontal) return info.direction ?? 'TB';
  if (vertical >= horizontal) return down >= 0 ? 'TB' : 'BT';
  return right >= 0 ? 'LR' : 'RL';
}

/** Nodo più vicino nella direzione di una freccia, privilegiando quelli allineati. */
export function nearestInDirection(positions, fromId, key) {
  const origin = positions.get(fromId);
  if (!origin) return null;
  const [ux, uy] = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
  let best = null, score = Infinity;
  for (const [id, p] of positions) {
    if (id === fromId) continue;
    const dx = p.x - origin.x, dy = p.y - origin.y;
    const along = dx * ux + dy * uy;
    if (along <= 1) continue;
    const across = Math.abs(dx * uy - dy * ux);
    const value = along + across * 2.5;
    if (value < score) { score = value; best = id; }
  }
  return best;
}

/** Elemento del testo di un nodo, per copiarne carattere e dimensione nella rinomina. */
export function labelElement(element) {
  return element.querySelector('.pele-label, foreignObject div, .nodeLabel, text') ?? element;
}

/** Colore di riempimento della forma di un nodo, per l'editor sovrapposto. */
export function shapeFill(element) {
  const shape = element.querySelector('rect, polygon, circle, ellipse, path');
  if (!shape) return '';
  const fill = getComputedStyle(shape).fill;
  return fill && fill !== 'none' ? fill : '';
}
