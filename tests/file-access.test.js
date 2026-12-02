import { test, expect } from 'bun:test';
import { mkdtemp, writeFile, symlink, unlink, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createFileAccess } from '../server/files.ts';

test('file authorization is repeated after replacement with a symlink outside its root', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(),'viewer-root-')));
  const outside = await mkdtemp(join(tmpdir(),'viewer-outside-'));
  const file = join(root,'diagram.mmd');
  const target = join(outside,'diagram.mmd');
  const access = createFileAccess([root]);
  try {
    await writeFile(file,'flowchart TD\n A-->B');
    await writeFile(target,'outside');
    expect((await access.openFile(file)).text).toContain('flowchart');
    await unlink(file); await symlink(target,file);
    await expect(access.openFile(file)).rejects.toThrow('file non consentito');
  } finally { await rm(root,{recursive:true,force:true}); await rm(outside,{recursive:true,force:true}); }
});

test('saving writes atomically only allowed diagrams whose content is still the expected one', async () => {
  const { stat, readFile, readdir, chmod } = await import('node:fs/promises');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'viewer-save-')));
  const outside = await mkdtemp(join(tmpdir(), 'viewer-save-outside-'));
  const file = join(root, 'diagram.mmd');
  const access = createFileAccess([root]);
  try {
    await writeFile(file, 'flowchart TD\n A-->B');
    await chmod(file, 0o640);
    await access.saveFile(file, 'flowchart TD\n A[Start]-->B', 'flowchart TD\n A-->B');
    expect(await readFile(file, 'utf8')).toBe('flowchart TD\n A[Start]-->B');
    expect((await stat(file)).mode & 0o777).toBe(0o640);
    expect(await readdir(root)).toEqual(['diagram.mmd']);
    await expect(access.saveFile(file, 'x', 'flowchart TD\n A-->B')).rejects.toThrow('cambiato');
    expect(await readFile(file, 'utf8')).toBe('flowchart TD\n A[Start]-->B');
    await writeFile(join(root, 'notes.txt'), 'text');
    await expect(access.saveFile(join(root, 'notes.txt'), 'x', 'text')).rejects.toThrow('file non consentito');
    await writeFile(join(outside, 'other.mmd'), 'flowchart TD');
    await expect(access.saveFile(join(outside, 'other.mmd'), 'x', 'flowchart TD')).rejects.toThrow('file non consentito');
    expect(await readFile(join(outside, 'other.mmd'), 'utf8')).toBe('flowchart TD');
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});
