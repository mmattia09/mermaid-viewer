/* Campo di modifica di un'etichetta: testo su più righe con grassetto, corsivo
 * e codice come appaiono nel diagramma. Legge e restituisce Markdown; come
 * scriverlo nel sorgente lo decide public/editing.
 */

import { parseLabel, serializeLabel } from '../editing/label.js';

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** Tiene il cursore fuori dal tratto formattato appena inserito; non viene mai salvato. */
const OUTSIDE = '\u200b';

const toHTML = text => parseLabel(text).map(runs => runs.map(run => {
  let html = escape(run.text);
  if (run.code) html = `<code>${html}</code>`;
  if (run.italic) html = `<i>${html}</i>`;
  if (run.bold) html = `<b>${html}</b>`;
  return html;
}).join('')).join('<br>');

/** Markdown digitato a mano: si formatta appena si chiude il marcatore. */
const TYPED = {
  '*': [[/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, 'b'], [/(?<!\*)\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'i']],
  '`': [[/`([^`]+)`$/, 'code']],
};

function readRuns(root) {
  const lines = [[]];
  let started = false;
  const visit = (node, style) => {
    if (node.nodeType === Node.TEXT_NODE) {
      node.data.replaceAll(OUTSIDE, '').replaceAll('\u00a0', ' ').split('\n').forEach((text, k) => {
        if (k) lines.push([]);
        if (!text) return;
        started = true;
        const line = lines.at(-1), last = line.at(-1);
        if (last && last.bold === style.bold && last.italic === style.italic && last.code === style.code) last.text += text;
        else line.push({ text, ...style });
      });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.tagName === 'BR') { lines.push([]); started = true; return; }
    if (/^(?:DIV|P)$/.test(node.tagName)) {
      if (started) lines.push([]);
      if (node.childNodes.length === 1 && node.firstChild.tagName === 'BR') return;
    }
    const next = { ...style };
    if (/^(?:B|STRONG)$/.test(node.tagName)) next.bold = true;
    if (/^(?:I|EM)$/.test(node.tagName)) next.italic = true;
    if (node.tagName === 'CODE') next.code = true;
    // Chrome può esprimere la rimozione di uno stile con uno span annidato.
    const { fontWeight, fontStyle } = node.style;
    if (fontWeight) next.bold = fontWeight === 'bold' || Number(fontWeight) >= 600;
    if (fontStyle) next.italic = fontStyle === 'italic';
    for (const child of node.childNodes) visit(child, next);
  };
  for (const child of root.childNodes) visit(child, { bold: false, italic: false, code: false });
  return lines;
}

export function createLabelEditor({ value, label, placeholder }) {
  const element = document.createElement('div');
  element.className = 'mv-inline';
  element.contentEditable = 'true';
  element.spellcheck = false;
  element.setAttribute('role', 'textbox');
  element.setAttribute('aria-multiline', 'true');
  element.setAttribute('aria-label', label);
  if (placeholder) element.dataset.placeholder = placeholder;
  element.innerHTML = toHTML(value);

  const read = () => serializeLabel(readRuns(element));
  const exec = (command, argument) => document.execCommand(command, false, argument);
  const caretIn = tag => {
    const node = getSelection().anchorNode;
    const found = (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest(tag);
    return found && element.contains(found) ? found : null;
  };

  const commands = {
    bold: () => exec('bold'),
    italic: () => exec('italic'),
    code() {
      const inside = caretIn('code'), selection = getSelection();
      if (inside) {
        selection.selectAllChildren(inside);
        const text = inside.textContent;
        // Selezionare anche il tag: altrimenti il testo nuovo ne eredita lo stile.
        const range = document.createRange();
        range.selectNode(inside);
        selection.removeAllRanges(); selection.addRange(range);
        exec('insertHTML', `${OUTSIDE}${escape(text)}`);
      } else if (!selection.isCollapsed) {
        const text = selection.toString().replace(/[`\n]+/g, ' ');
        exec('insertHTML', `<code>${escape(text)}</code>${OUTSIDE}`);
      }
    },
    newline: () => exec('insertLineBreak'),
    undo: () => exec('undo'),
    redo: () => exec('redo'),
    selectAll: () => getSelection().selectAllChildren(element),
  };
  const format = command => { element.focus({ preventScroll: true }); commands[command]?.(); element.dispatchEvent(new Event('mv-change')); };
  const state = () => ({ bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'), code: Boolean(caretIn('code')) });

  element.addEventListener('beforeinput', event => {
    if (event.inputType === 'formatUnderline') event.preventDefault();
  });
  element.addEventListener('input', event => {
    const rules = event.inputType === 'insertText' && !event.isComposing ? TYPED[event.data?.at(-1)] : null;
    const selection = getSelection(), node = selection.anchorNode;
    if (!rules || node?.nodeType !== Node.TEXT_NODE || caretIn('code')) return;
    const before = node.data.slice(0, selection.anchorOffset);
    for (const [pattern, tag] of rules) {
      const match = pattern.exec(before);
      if (!match) continue;
      const range = document.createRange();
      range.setStart(node, match.index); range.setEnd(node, before.length);
      selection.removeAllRanges(); selection.addRange(range);
      exec('insertHTML', `<${tag}>${escape(match[1].replaceAll(OUTSIDE, ''))}</${tag}>${OUTSIDE}`);
      break;
    }
  });
  element.addEventListener('paste', event => {
    event.preventDefault();
    exec('insertHTML', toHTML(event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').trim()));
  });
  for (const type of ['dragover', 'drop']) element.addEventListener(type, event => { event.preventDefault(); event.stopPropagation(); });

  return {
    element, read, format, state,
    selectAll() { element.focus({ preventScroll: true }); getSelection().selectAllChildren(element); },
  };
}
