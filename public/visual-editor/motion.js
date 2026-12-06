/* Continuità dopo il relayout.
 *
 * Ogni modifica ricalcola il layout e i nodi cambiano posto. Prima del nuovo
 * disegno si conoscono le vecchie posizioni (nel sistema del canvas); dopo, la
 * vista si sposta per lasciare fermo il nodo di riferimento e ogni nodo scivola
 * dalla vecchia alla nuova posizione (FLIP sugli id). Archi, etichette e
 * sottografi compaiono in dissolvenza. Con prefers-reduced-motion resta solo
 * l'ancoraggio.
 */

const DURATION = 240;
const EASING = 'cubic-bezier(.2, .7, .2, 1)';
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Trasformazione SVG già presente come valore CSS equivalente. */
function baseTransform(element) {
  const matrix = element.transform?.baseVal?.consolidate?.()?.matrix;
  return matrix ? `matrix(${matrix.a}, ${matrix.b}, ${matrix.c}, ${matrix.d}, ${matrix.e}, ${matrix.f})` : '';
}

/**
 * @param before posizioni dei nodi prima del render (Map id → {x, y})
 * @param after posizioni dopo il render
 * @param anchors id candidati da tenere fermi, nell'ordine di preferenza
 * @returns spostamento della vista in pixel di schermo
 */
export function anchorShift(before, after, anchors, scale) {
  for (const id of anchors) {
    const a = before.get(id), b = after.get(id);
    if (a && b) return { id, dx: (a.x - b.x) * scale, dy: (a.y - b.y) * scale, ax: a.x - b.x, ay: a.y - b.y };
  }
  return { id: null, dx: 0, dy: 0, ax: 0, ay: 0 };
}

export function animateRelayout({ canvas, elements, before, after, shift }) {
  if (reducedMotion() || typeof Element.prototype.animate !== 'function') return;
  for (const [id, element] of elements) {
    const a = before.get(id), b = after.get(id);
    const base = baseTransform(element);
    if (!a) {
      element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION, easing: EASING });
      continue;
    }
    // Spostamento visivo che resta dopo l'ancoraggio della vista.
    const dx = a.x - b.x - shift.ax, dy = a.y - b.y - shift.ay;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    element.animate([
      { transform: `translate(${dx}px, ${dy}px) ${base}` },
      { transform: base || 'none' },
    ], { duration: DURATION, easing: EASING });
  }
  for (const element of canvas.querySelectorAll('.pele-edges, .pele-edge-labels, .pele-clusters, .edgePaths, .edgeLabels, .clusters')) {
    element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION, easing: 'ease-out' });
  }
}
