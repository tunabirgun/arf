import { describe, it, expect } from 'vitest';
import { buildBundle, readBundle, normalizeNotes, mergeFolders, mergeRefs, mergeHls, collectWorkspaceAttachments, restoreWorkspaceRefs } from '../../src/lib/workspace.js';
import { TauriBackend } from '../../src/lib/vaultadapter.js';

describe('buildBundle', () => {
  it('produces the versioned bundle envelope', () => {
    const b = buildBundle([{ id: 'a' }], ['f'], [{ id: 'r' }], '1.5.0', '2026-01-01T00:00:00.000Z', ['LibFolder'], { 'ref:x': ['a note'] });
    expect(b).toEqual({
      arf: 1, app: 'Arf', version: '1.5.0', exported: '2026-01-01T00:00:00.000Z',
      notes: [{ id: 'a' }], folders: ['f'], refs: [{ id: 'r' }], libFolders: ['LibFolder'], readerHls: { 'ref:x': ['a note'] },
    });
  });
  it('never carries the local _flushed sync marker, and leaves the source notes untouched', () => {
    const src = [{ id: 'a', updated: 'u', _flushed: 'u', _path: 'a.md' }];
    const b = buildBundle(src, [], [], '2.1.0', 'x');
    expect(b.notes).toEqual([{ id: 'a', updated: 'u', _path: 'a.md' }]);
    expect('_flushed' in b.notes[0]).toBe(false);
    expect(JSON.stringify(b)).not.toContain('_flushed');
    expect(src[0]._flushed).toBe('u');
  });
  it('never carries the per-load _stamped marker, in a bundle or through an import', () => {
    const b = buildBundle([{ id: 'a', updated: 'u', _stamped: true }], [], [], '2.1.0', 'x');
    expect(b.notes).toEqual([{ id: 'a', updated: 'u' }]);
    expect('_stamped' in normalizeNotes([{ id: 'a', _stamped: true }], new Map(), () => 'n')[0]).toBe(false);
  });
  it('serializes the attached reference file bytes in the portable bundle', () => {
    const path = 'attachments/source.pdf';
    const refs = [{ id: 'r', attachment: { path, kind: 'pdf' } }];
    const b = buildBundle([], [], refs, '3.0.0', 'x', [], {}, [{ path, base64: 'AP9A' }]);
    expect(readBundle(JSON.stringify(b)).attachments).toEqual([{ path, base64: 'AP9A' }]);
  });
});

describe('workspace reference attachments', () => {
  const path = 'attachments/source.pdf';
  const ref = { id: 'source', authors: [], attachment: { path, name: 'Source.pdf', kind: 'pdf' } };
  const bytes = Uint8Array.from({ length: 102403 }, (_, index) => index % 256);
  function vault(files = new Map()) {
    return new TauriBackend('vault', {
      readFile: async (name) => files.get(name),
      exists: async (name) => files.has(name),
      mkdir: async () => {},
      writeFile: async (name, data, options) => {
        expect(options).toEqual({ createNew: true });
        if (files.has(name)) throw new Error('File exists');
        files.set(name, data);
      },
    });
  }

  it('packs and restores the original bytes and reference metadata', async () => {
    const exported = await collectWorkspaceAttachments([ref], vault(new Map([['vault/' + path, bytes]])));
    expect(exported.skipped).toBe(0);
    const bundle = readBundle(JSON.stringify(buildBundle([], [], [ref], '3.0.0', 'x', [], {}, exported.attachments)));
    const destination = vault();
    const result = await restoreWorkspaceRefs([], bundle.refs, bundle.attachments, destination);
    expect(result).toEqual({ refs: [ref], restored: 1, skipped: 0 });
    expect(await destination.readBinary(path)).toEqual(bytes);
  });

  it('retains conflicting files and reuses its restored copy on an identical re-import', async () => {
    const original = new Uint8Array([1, 2, 3]);
    const disk = new Map([['vault/' + path, original]]);
    const destination = vault(disk);
    const other = { id: 'other', attachment: { path: 'attachments/SOURCE.PDF' } };
    const files = [{ path, base64: 'AP9A' }];
    const result = await restoreWorkspaceRefs([other], [ref], files, destination);
    const restored = result.refs[0];
    expect(restored.attachment.path).toBe('attachments/source-2.pdf');
    expect(await destination.readBinary(path)).toEqual(original);
    expect(await destination.readBinary(restored.attachment.path)).toEqual(new Uint8Array([0, 255, 64]));
    expect(await restoreWorkspaceRefs([other, restored], [ref], files, destination)).toEqual(result);
    expect(disk.size).toBe(2);
  });

  it('reports an unreadable export file and keeps local attachments on incomplete imports', async () => {
    expect(await collectWorkspaceAttachments([ref], vault())).toEqual({ attachments: [], skipped: 1 });
    const local = { ...ref, attachment: { ...ref.attachment, path: 'attachments/local.pdf' } };
    const result = await restoreWorkspaceRefs([local], [ref], undefined, vault());
    expect(result).toEqual({ refs: [local], restored: 0, skipped: 1 });
    const browser = await restoreWorkspaceRefs([], [ref], [{ path, base64: 'AP9A' }], null);
    expect(browser).toEqual({ refs: [{ ...ref, attachment: undefined }], restored: 0, skipped: 1 });
  });

  it('reports a failed disk write without adopting an unrestored source path', async () => {
    const destination = vault();
    destination.fs.writeFile = async () => { throw new Error('Write failed'); };
    const result = await restoreWorkspaceRefs([], [ref], [{ path, base64: 'AP9A' }], destination);
    expect(result).toEqual({ refs: [{ ...ref, attachment: undefined }], restored: 0, skipped: 1 });
  });
});

describe('mergeHls', () => {
  const y = (t) => ({ text: t, color: 'yellow' });
  it('unions highlights per key by text without dropping either side', () => {
    const a = { 'ref:1': [y('one'), y('two')], 'ref:2': [y('x')] };
    const b = { 'ref:1': [y('two'), y('three')], 'ref:3': [y('y')] };
    expect(mergeHls(a, b)).toEqual({ 'ref:1': [y('one'), y('two'), y('three')], 'ref:2': [y('x')], 'ref:3': [y('y')] });
  });
  it('coerces legacy string highlights to the default colour', () => {
    expect(mergeHls({ 'ref:1': ['old'] }, { 'ref:1': [{ text: 'new', color: 'green' }] }))
      .toEqual({ 'ref:1': [y('old'), { text: 'new', color: 'green' }] });
  });
  it('lets incoming win on a colour clash for the same text', () => {
    expect(mergeHls({ k: [{ text: 's', color: 'yellow' }] }, { k: [{ text: 's', color: 'pink' }] }))
      .toEqual({ k: [{ text: 's', color: 'pink' }] });
  });
  it('ignores non-arrays and drops empty/blank keys', () => {
    expect(mergeHls({ a: 'nope', b: [] }, { c: [y('keep')] })).toEqual({ c: [y('keep')] });
  });
  it('tolerates null inputs', () => {
    expect(mergeHls(null, { k: [y('v')] })).toEqual({ k: [y('v')] });
    expect(mergeHls({}, null)).toEqual({});
  });
});

describe('readBundle', () => {
  it('parses a valid bundle', () => {
    expect(readBundle(JSON.stringify({ notes: [] })).notes).toEqual([]);
  });
  it('rejects JSON that is not a bundle', () => {
    expect(() => readBundle('{}')).toThrow(/Not an Arf workspace/);
    expect(() => readBundle(JSON.stringify({ notes: 'nope' }))).toThrow(/Not an Arf workspace/);
  });
  it('throws on malformed JSON', () => {
    expect(() => readBundle('not json{')).toThrow();
  });
});

describe('normalizeNotes', () => {
  it('drops the source _path and adopts this vault\'s local path for a same-id note', () => {
    const localPath = new Map([['a', 'local/a.md']]);
    const [n] = normalizeNotes([{ id: 'a', _path: 'source/elsewhere.md', title: 'T' }], localPath, () => 'GEN');
    expect(n._path).toBe('local/a.md');
  });
  it('backfills a missing id so id-less notes do not collapse into one', () => {
    const out = normalizeNotes([{ title: 'one' }, { title: 'two' }], new Map(), (() => { let i = 0; return () => 'GEN' + (++i); })());
    expect(out.map((n) => n.id)).toEqual(['GEN1', 'GEN2']);
  });
  it('coerces bad field types to safe defaults', () => {
    const [n] = normalizeNotes([{ id: 'a', title: 42, tags: 'x', body: null, folder: 5 }], new Map(), () => 'GEN');
    expect(n.title).toBe('Untitled');
    expect(n.tags).toEqual([]);
    expect(n.body).toBe('');
    expect(n.folder).toBe('');
  });
  it('drops a _flushed marker carried in from another machine', () => {
    const [n] = normalizeNotes([{ id: 'a', updated: 'u', _flushed: 'u' }], new Map(), () => 'GEN');
    expect('_flushed' in n).toBe(false);
  });
  it('skips non-object entries', () => {
    const out = normalizeNotes([null, 'x', 3, { id: 'a' }], new Map(), () => 'GEN');
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('a');
  });
});

describe('mergeFolders', () => {
  it('unions and dedupes non-empty paths', () => {
    expect(mergeFolders(['a'], ['b', 'a', '', 3, null])).toEqual(['a', 'b']);
  });
});

describe('mergeRefs', () => {
  it('merges by id (incoming wins) and repairs a missing authors array', () => {
    const out = mergeRefs(
      [{ id: 'r1', title: 'old', authors: [{ f: 'X' }] }],
      [{ id: 'r1', title: 'new' }, { id: 'r2', title: 'added' }],
    );
    const r1 = out.find((r) => r.id === 'r1');
    const r2 = out.find((r) => r.id === 'r2');
    expect(out).toHaveLength(2);
    expect(r1.title).toBe('new');
    expect(Array.isArray(r1.authors)).toBe(true);
    expect(Array.isArray(r2.authors)).toBe(true);
  });
  it('skips refs without an id', () => {
    expect(mergeRefs([], [{ title: 'no id' }, null, { id: 'ok' }])).toHaveLength(1);
  });
});
