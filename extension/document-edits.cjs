/* Patch inviate dall'anteprima applicate al TextDocument con un WorkspaceEdit:
 * il documento resta non salvato e undo/redo sono quelli nativi dell'editor. */

const MAX_EDITS = 1000;
const MAX_TEXT = 1_000_000;

/** Sostituzioni ben formate, dentro il documento e senza sovrapposizioni. */
function validEdits(edits, length) {
  if (!Array.isArray(edits) || !edits.length || edits.length > MAX_EDITS) return false;
  const ok = edits.every(edit => edit && Number.isInteger(edit.start) && Number.isInteger(edit.end) &&
    edit.start >= 0 && edit.start <= edit.end && edit.end <= length &&
    typeof edit.text === 'string' && edit.text.length <= MAX_TEXT);
  if (!ok) return false;
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  return sorted.every((edit, k) => k === 0 || edit.start >= sorted[k - 1].end);
}

/** Applica la patch solo se il documento è ancora alla versione vista dall'anteprima. */
async function applyDocumentEdits(vscode, document, { version, edits } = {}) {
  if (!validEdits(edits, document.getText().length)) return { ok: false, code: 'invalid' };
  if (version !== document.version) return { ok: false, code: 'conflict' };
  const edit = new vscode.WorkspaceEdit();
  for (const { start, end, text } of edits) {
    edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), text);
  }
  return (await vscode.workspace.applyEdit(edit)) ? { ok: true } : { ok: false, code: 'rejected' };
}

/**
 * Undo e redo agiscono sull'editor del documento, così la cronologia resta una
 * sola: quella che l'utente usa anche con Cmd/Ctrl+Z nel file.
 */
async function runDocumentHistory(vscode, document, command, panel) {
  if (command !== 'undo' && command !== 'redo') return;
  const visible = vscode.window.visibleTextEditors.find(editor => editor.document === document);
  await vscode.window.showTextDocument(document, {
    viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One, preserveFocus: false, preview: false,
  });
  await vscode.commands.executeCommand(command);
  panel?.reveal(panel.viewColumn, false);
}

module.exports = { applyDocumentEdits, runDocumentHistory, validEdits };
