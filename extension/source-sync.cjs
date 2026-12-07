/* Legame tra anteprima e sorgente in modalità Modifica.
 *
 * Selezionare un nodo o un arco nell'anteprima evidenzia il suo testo e lo
 * porta in vista nell'editor, senza spostare il cursore (che resta
 * dell'utente). Muovere il cursore nell'editor manda all'anteprima l'offset,
 * che evidenzia l'elemento corrispondente. Nessuna delle due direzioni cambia
 * la selezione dell'altra, quindi non ci sono anelli.
 */

const CURSOR_DELAY = 60;

function createSourceSync(vscode, document, post) {
  const decoration = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
    borderColor: new vscode.ThemeColor('focusBorder'),
    borderStyle: 'solid',
    borderWidth: '1px',
    borderRadius: '2px',
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.findMatchForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
  });
  let range = null;
  let timer;
  const editors = () => vscode.window.visibleTextEditors.filter(editor => editor.document === document);
  const apply = () => editors().forEach(editor => editor.setDecorations(decoration, range ? [range] : []));

  /** Evidenzia [start, end) e lo mostra; un range non valido toglie l'evidenziazione. */
  function reveal(value) {
    const length = document.getText().length;
    const valid = value && Number.isInteger(value.start) && Number.isInteger(value.end) && value.start >= 0 && value.start <= value.end && value.end <= length;
    range = valid ? new vscode.Range(document.positionAt(value.start), document.positionAt(value.end)) : null;
    apply();
    if (range) editors().forEach(editor => editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport));
    return Boolean(range);
  }

  const listeners = [
    vscode.window.onDidChangeVisibleTextEditors(apply),
    // Dopo una modifica il range è superato: l'anteprima ne manda uno nuovo.
    vscode.workspace.onDidChangeTextDocument(event => { if (event.document === document && range) { range = null; apply(); } }),
    vscode.window.onDidChangeTextEditorSelection(event => {
      if (event.textEditor.document !== document) return;
      clearTimeout(timer);
      timer = setTimeout(() => post({ type: 'cursor', offset: document.offsetAt(event.selections[0].active), version: document.version }), CURSOR_DELAY);
    }),
  ];

  return {
    reveal,
    dispose() {
      clearTimeout(timer);
      listeners.forEach(listener => listener.dispose());
      decoration.dispose();
    },
  };
}

module.exports = { createSourceSync };
