import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const {
	bucketOpenArgs,
	bucketRefToTarget,
	clickActionFor,
	folderRowAction,
	frontmatterLineCount,
	isMarkdownPath,
	normalizeMatchText,
	parsePreviewLink,
	parseSubpath,
	popTarget,
	pushTarget,
	samePreviewTarget,
	stripFrontmatter,
	taskTextFromSourceLine,
} = await load('../../src/ui/preview-target.ts');

test('isMarkdownPath only accepts markdown extensions', () => {
	assert.equal(isMarkdownPath('Note.md'), true);
	assert.equal(isMarkdownPath('folder/Note.MD'), true);
	assert.equal(isMarkdownPath('folder/image.png'), false);
	assert.equal(isMarkdownPath('folder/doc.pdf'), false);
	assert.equal(isMarkdownPath('folder/noext'), false);
});

test('stripFrontmatter removes a leading YAML block and keeps the body', () => {
	assert.equal(
		stripFrontmatter('---\nProject: X\naliases:\n  - a\n---\n# Title\nBody'),
		'# Title\nBody',
	);
	assert.equal(stripFrontmatter('# No frontmatter\nBody'), '# No frontmatter\nBody');
	assert.equal(
		stripFrontmatter('---\r\ntitle: y\r\n---\r\nBody'),
		'Body',
	);
	// A mid-document divider is not frontmatter.
	assert.equal(stripFrontmatter('Intro\n---\nBody'), 'Intro\n---\nBody');
});

test('parsePreviewLink splits anchor from target', () => {
	assert.deepEqual(parsePreviewLink('Note#标题'), {
		path: 'Note',
		subpath: '#标题',
	});
	assert.deepEqual(parsePreviewLink('dir/Note.md#^block'), {
		path: 'dir/Note.md',
		subpath: '#^block',
	});
	assert.deepEqual(parsePreviewLink('#标题'), {
		path: '',
		subpath: '#标题',
	});
	assert.deepEqual(parsePreviewLink('Note'), { path: 'Note', subpath: '' });
	assert.equal(parsePreviewLink(''), null);
	assert.equal(parsePreviewLink('   '), null);
	assert.equal(parsePreviewLink('#'), null);
	assert.equal(parsePreviewLink('https://example.com/a'), null);
	assert.equal(parsePreviewLink('mailto:a@b.com'), null);
});

test('clickActionFor maps modifier clicks to open and plain clicks to preview', () => {
	assert.equal(clickActionFor(undefined), 'preview');
	assert.equal(clickActionFor({}), 'preview');
	assert.equal(clickActionFor({ metaKey: true }), 'open');
	assert.equal(clickActionFor({ ctrlKey: true }), 'open');
});

test('pushTarget appends and skips adjacent duplicate targets', () => {
	const a = { path: 'A.md' };
	const b = { path: 'B.md' };
	const first = pushTarget([], a);
	assert.deepEqual(first, [a]);
	const second = pushTarget(first, b);
	assert.deepEqual(second, [a, b]);
	// Same path + same line directly on top: no duplicate pushed.
	const duplicate = pushTarget(second, { path: 'B.md' });
	assert.deepEqual(duplicate, [a, b]);
	// Same path but different line is a distinct target.
	const withLine = pushTarget(second, { path: 'B.md', line: 3 });
	assert.deepEqual(withLine, [a, b, { path: 'B.md', line: 3 }]);
	assert.notEqual(first, pushTarget([], a));
});

test('popTarget removes from the top and keeps empty stacks empty', () => {
	const a = { path: 'A.md' };
	const b = { path: 'B.md' };
	assert.deepEqual(popTarget([a, b]), [a]);
	assert.deepEqual(popTarget([a]), []);
	assert.deepEqual(popTarget([]), []);
});

test('samePreviewTarget compares path, kind and line', () => {
	const a = { path: 'A.md', kind: 'note' };
	assert.equal(samePreviewTarget(a, { path: 'A.md', kind: 'note' }), true);
	assert.equal(samePreviewTarget(a, { path: 'A.md', kind: 'task' }), false);
	assert.equal(samePreviewTarget(a, null), false);
	assert.equal(samePreviewTarget(null, undefined), false);
	assert.equal(
		samePreviewTarget({ path: 'A.md', line: 1 }, { path: 'A.md', line: 1 }),
		true,
	);
	assert.equal(
		samePreviewTarget({ path: 'A.md', line: 1 }, { path: 'A.md', line: 2 }),
		false,
	);
	// Subpath changes within the same file keep the list row highlighted.
	assert.equal(
		samePreviewTarget(
			{ path: 'A.md', kind: 'note', subpath: '#One' },
			{ path: 'A.md', kind: 'note', subpath: '#Two' },
		),
		true,
	);
});

test('parseSubpath resolves headings and blocks', () => {
	assert.deepEqual(parseSubpath('#标题'), { type: 'heading', value: '标题' });
	assert.deepEqual(parseSubpath('#%E6%A0%87%E9%A2%98'), {
		type: 'heading',
		value: '标题',
	});
	assert.deepEqual(parseSubpath('#^block-id'), {
		type: 'block',
		value: 'block-id',
	});
	assert.deepEqual(parseSubpath('#heading one'), {
		type: 'heading',
		value: 'heading one',
	});
	assert.equal(parseSubpath(undefined), null);
	assert.equal(parseSubpath(''), null);
	assert.equal(parseSubpath('#'), null);
	assert.deepEqual(parseSubpath('#%E0%A4%A'), {
		type: 'heading',
		value: '%E0%A4%A',
	});
	assert.equal(parseSubpath('#^'), null);
});

test('pushTarget dedupes by path, line and subpath', () => {
	const base = [{ path: 'A.md', subpath: '#One' }];
	const differentSubpath = pushTarget(base, { path: 'A.md', subpath: '#Two' });
	assert.deepEqual(differentSubpath, [
		{ path: 'A.md', subpath: '#One' },
		{ path: 'A.md', subpath: '#Two' },
	]);
	const duplicate = pushTarget(differentSubpath, {
		path: 'A.md',
		subpath: '#Two',
	});
	assert.deepEqual(duplicate, differentSubpath);
	const withoutSubpath = pushTarget(base, { path: 'A.md' });
	assert.deepEqual(withoutSubpath, [
		{ path: 'A.md', subpath: '#One' },
		{ path: 'A.md' },
	]);
	assert.deepEqual(popTarget(withoutSubpath), [
		{ path: 'A.md', subpath: '#One' },
	]);
});

test('frontmatterLineCount counts only a leading YAML block', () => {
	assert.equal(frontmatterLineCount('---\na: 1\nb: 2\n---\n# Title'), 4);
	assert.equal(frontmatterLineCount('---\na: 1\n---'), 3);
	assert.equal(frontmatterLineCount('---\r\na: 1\r\n---\r\nBody'), 3);
	assert.equal(frontmatterLineCount('# No frontmatter\nBody'), 0);
	assert.equal(frontmatterLineCount('Intro\n---\na: 1\n---'), 0);
});

test('taskTextFromSourceLine extracts the task text at a 0-based line', () => {
	const raw =
		'---\nProject: X\n---\n# 任务\n- [ ] Do the thing\n  * [x] Nested item %%hidden%%\n1. [>] Forwarded <!-- note -->\n\nPlain paragraph';
	assert.equal(taskTextFromSourceLine(raw, 4), 'Do the thing');
	assert.equal(taskTextFromSourceLine(raw, 5), 'Nested item');
	assert.equal(taskTextFromSourceLine(raw, 6), 'Forwarded');
	assert.equal(taskTextFromSourceLine(raw, 3), null);
	assert.equal(taskTextFromSourceLine(raw, 8), null);
	assert.equal(taskTextFromSourceLine(raw, 99), null);
	assert.equal(taskTextFromSourceLine(raw, -1), null);
	assert.equal(taskTextFromSourceLine(raw, 1.5), null);
});

test('normalizeMatchText collapses whitespace and case', () => {
	assert.equal(normalizeMatchText('  Do   THE\nThing '), 'do the thing');
});

test('bucketRefToTarget keeps task line and drops it for notes/files', () => {
	assert.deepEqual(
		bucketRefToTarget({
			path: '3-任务/P/Task.md',
			label: 'Do it',
			kind: 'task',
			line: 12,
		}),
		{
			path: '3-任务/P/Task.md',
			label: 'Do it',
			line: 12,
			kind: 'task',
		},
	);
	assert.deepEqual(
		bucketRefToTarget({
			path: '1-输入/Note.md',
			label: 'Note',
			kind: 'note',
			line: 8,
		}),
		{
			path: '1-输入/Note.md',
			label: 'Note',
			line: undefined,
			kind: 'note',
		},
	);
	assert.deepEqual(
		bucketRefToTarget({ path: '', label: 'Loose', kind: 'file', line: 2 }),
		{ path: '', label: 'Loose', line: undefined, kind: 'file' },
	);
});

test('bucketOpenArgs matches the original activate() semantics', () => {
	assert.deepEqual(
		bucketOpenArgs({
			path: '3-任务/P/Task.md',
			label: 'Do it',
			kind: 'task',
			line: 12,
		}),
		{ path: '3-任务/P/Task.md', line: 12, newTab: false },
	);
	assert.deepEqual(
		bucketOpenArgs({ path: 'Note.md', label: 'Note', kind: 'note', line: 4 }),
		{ path: 'Note.md', line: undefined, newTab: true },
	);
	assert.deepEqual(
		bucketOpenArgs({ path: 'a.png', label: 'a.png', kind: 'file' }),
		{ path: 'a.png', line: undefined, newTab: true },
	);
});

test('folderRowAction navigates folders and previews files unless modified', () => {
	assert.equal(folderRowAction(true, false), 'navigate');
	assert.equal(folderRowAction(true, true), 'navigate');
	assert.equal(folderRowAction(false, false), 'preview');
	assert.equal(folderRowAction(false, true), 'open');
});

test('note-preview-pane exposes the shared pane class', async () => {
	const mod = await load('../../src/ui/note-preview-pane.ts');
	assert.equal(typeof mod.NotePreviewPane, 'function');
	assert.equal(typeof mod.NotePreviewPane.prototype.open, 'function');
	assert.equal(typeof mod.NotePreviewPane.prototype.push, 'function');
	assert.equal(typeof mod.NotePreviewPane.prototype.back, 'function');
	assert.equal(typeof mod.NotePreviewPane.prototype.collapse, 'function');
	assert.equal(typeof mod.NotePreviewPane.prototype.destroy, 'function');
});
