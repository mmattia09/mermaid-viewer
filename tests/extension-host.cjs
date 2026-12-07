const vscode = require('vscode');
const assert = require('node:assert/strict');
const path = require('node:path');
exports.run = async () => {
  const extension = vscode.extensions.getExtension('mmattia09.mermaid-viewer');
  assert.ok(extension, 'Extension is discoverable');
  await extension.activate();
  assert.ok((await vscode.commands.getCommands()).includes('mermaidViewer.openPreview'));
  const doc = await vscode.workspace.openTextDocument(path.resolve(__dirname, 'fixtures/flow.mmd'));
  assert.equal(doc.languageId, 'mermaid', 'File is recognized as Mermaid');
  assert.ok(extension.packageJSON.contributes.grammars.some(g => g.language === 'mermaid'));
  assert.ok(extension.packageJSON.contributes.languages[0].icon.dark);
  await vscode.window.showTextDocument(doc);
  await Promise.all([
    vscode.commands.executeCommand('mermaidViewer.openPreview', doc.uri),
    vscode.commands.executeCommand('mermaidViewer.openPreview', doc.uri),
  ]);
  await new Promise(resolve => setTimeout(resolve, 2000));
  const preview = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab => tab.input instanceof vscode.TabInputWebview);
  assert.ok(preview, 'Preview opened beside the file');
  assert.equal(vscode.window.tabGroups.all.length, 2);
  const edit = new vscode.WorkspaceEdit();
  edit.insert(doc.uri, new vscode.Position(0, 0), '%% unsaved update\n');
  await vscode.workspace.applyEdit(edit);
  assert.ok(doc.isDirty);
  await new Promise(resolve => setTimeout(resolve, 300));
  await vscode.commands.executeCommand('mermaidViewer.openPreview', doc.uri);
  assert.equal(vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab => tab.input instanceof vscode.TabInputWebview).length, 1);
  // Visual editing: preview patches become WorkspaceEdits on the open document.
  const { applyDocumentEdits, runDocumentHistory } = require('../extension/document-edits.cjs');
  const { applyOperation } = await import(require('node:url').pathToFileURL(path.resolve(__dirname, '../public/editing/patch.js')).href);
  const before = doc.getText();
  const { edits, text: expected } = applyOperation(before, { type: 'renameNode', id: 'C', label: 'Pele (edited)' });
  assert.deepEqual(await applyDocumentEdits(vscode, doc, { version: doc.version - 1, edits }), { ok: false, code: 'conflict' });
  assert.deepEqual(await applyDocumentEdits(vscode, doc, { version: doc.version, edits: [{ start: -1, end: 2, text: '' }] }), { ok: false, code: 'invalid' });
  assert.equal(doc.getText(), before, 'Rejected patches leave the document untouched');
  assert.deepEqual(await applyDocumentEdits(vscode, doc, { version: doc.version, edits }), { ok: true });
  assert.equal(doc.getText(), expected, 'Patch applied to the unsaved document');
  const previewPanel = { viewColumn: vscode.ViewColumn.Two, reveal() { this.revealed = true; } };
  await runDocumentHistory(vscode, doc, 'undo', previewPanel);
  assert.equal(doc.getText(), before, 'Editor undo reverts the preview edit');
  await runDocumentHistory(vscode, doc, 'redo', previewPanel);
  assert.equal(doc.getText(), expected, 'Editor redo reapplies the preview edit');
  assert.ok(previewPanel.revealed, 'Focus returns to the preview after undo/redo');
  // Selection in the preview highlights the source; the editor cursor is sent back to the preview.
  const { createSourceSync } = require('../extension/source-sync.cjs');
  const posted = [];
  const sync = createSourceSync(vscode, doc, message => posted.push(message));
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  const nodeStart = doc.getText().indexOf('C[');
  const selectionBefore = editor.selection;
  assert.ok(sync.reveal({ start: nodeStart, end: nodeStart + 5 }), 'A valid range is highlighted');
  assert.ok(editor.selection.isEqual(selectionBefore), 'Revealing does not move the user cursor');
  assert.equal(sync.reveal({ start: -1, end: 4 }), false, 'Invalid ranges are ignored');
  assert.equal(sync.reveal(null), false, 'A null range clears the highlight');
  editor.selection = new vscode.Selection(doc.positionAt(nodeStart + 1), doc.positionAt(nodeStart + 1));
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(posted.at(-1), { type: 'cursor', offset: nodeStart + 1, version: doc.version }, 'Cursor moves reach the preview');
  sync.dispose();
  await vscode.window.tabGroups.close(preview);
  await vscode.window.showTextDocument(doc);
  await vscode.commands.executeCommand('workbench.action.files.revert');
  console.log('VS Code: activation, side preview, unsaved edit, visual edit with undo/redo, reuse and disposal passed');
};
