import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const {
	PREVIEW_SEARCH_HIT_CLASS,
	collectPreviewSearchHits,
	applyPreviewSearchHighlight,
	findPreviewMatchRanges,
	hasPreviewSearchQuery,
	resolvePreviewHitLine,
	splitPreviewQuery,
	stepPreviewHitIndex,
} = await load('../../src/ui/preview-search.ts');

function rangeTexts(text, query, options) {
	return findPreviewMatchRanges(text, query, options).map((range) =>
		text.slice(range.start, range.end),
	);
}

test('findPreviewMatchRanges is case-insensitive by default and honours caseSensitive', () => {
	assert.deepEqual(rangeTexts('Hello hello HELLO', 'hello'), [
		'Hello',
		'hello',
		'HELLO',
	]);
	assert.deepEqual(
		rangeTexts('Hello hello HELLO', 'hello', { caseSensitive: true }),
		['hello'],
	);
});

test('findPreviewMatchRanges treats regex metacharacters literally', () => {
	assert.deepEqual(rangeTexts('学 c++ 与 C++ 手册', 'c++'), ['c++', 'C++']);
	assert.deepEqual(rangeTexts('a.b axb a.b', 'a.b'), ['a.b', 'a.b']);
	assert.deepEqual(rangeTexts('(x) x (x)', '(x)'), ['(x)', '(x)']);
});

test('a string query stays one literal and is not split on whitespace', () => {
	assert.deepEqual(rangeTexts('foo bar baz foo bar', 'foo bar'), [
		'foo bar',
		'foo bar',
	]);
	assert.deepEqual(rangeTexts('foobar baz', 'foo bar'), []);
});

test('multi-token queries merge overlapping and adjacent ranges', () => {
	const overlapping = findPreviewMatchRanges('登录问题说明', ['登录', '登录问题']);
	assert.deepEqual(overlapping, [{ start: 0, end: 4 }]);

	const adjacent = findPreviewMatchRanges('abcd', ['ab', 'cd']);
	assert.deepEqual(adjacent, [{ start: 0, end: 4 }]);

	const separate = findPreviewMatchRanges('ab x cd', ['ab', 'cd']);
	assert.deepEqual(separate, [
		{ start: 0, end: 2 },
		{ start: 5, end: 7 },
	]);
});

test('empty or whitespace-only queries produce no ranges', () => {
	assert.deepEqual(findPreviewMatchRanges('hello', ''), []);
	assert.deepEqual(findPreviewMatchRanges('hello', '   '), []);
	assert.deepEqual(findPreviewMatchRanges('hello', []), []);
	assert.deepEqual(findPreviewMatchRanges('hello', ['', '  ']), []);
	assert.deepEqual(findPreviewMatchRanges('', 'hello'), []);
	assert.equal(hasPreviewSearchQuery('   '), false);
	assert.equal(hasPreviewSearchQuery([]), false);
	assert.equal(hasPreviewSearchQuery(['token']), true);
	assert.equal(hasPreviewSearchQuery('hello'), true);
});

test('wholeWord filters English word boundaries but keeps CJK and punctuation suffixes', () => {
	assert.deepEqual(
		rangeTexts('cat concatenate cat. cat', 'cat', { wholeWord: true }),
		['cat', 'cat', 'cat'],
	);
	assert.deepEqual(
		rangeTexts('笔记 笔记管理系统', '笔记', { wholeWord: true }),
		['笔记', '笔记'],
	);
	assert.deepEqual(
		rangeTexts('学 c++ 手册', 'c++', { wholeWord: true }),
		['c++'],
	);
	assert.deepEqual(
		rangeTexts('c++手册', 'c++', { wholeWord: true }),
		['c++'],
	);
});

test('splitPreviewQuery preserves the original text and marks hit segments', () => {
	const parts = splitPreviewQuery('登录问题说明', ['登录', '登录问题']);
	assert.equal(
		parts.map((part) => part.text).join(''),
		'登录问题说明',
	);
	assert.deepEqual(parts, [
		{ text: '登录问题', hit: true },
		{ text: '说明', hit: false },
	]);

	const plain = splitPreviewQuery('没有结果的文本', '命中');
	assert.deepEqual(plain, [{ text: '没有结果的文本', hit: false }]);

	assert.deepEqual(splitPreviewQuery('', 'x'), []);
});

test('stepPreviewHitIndex wraps around and handles empty or unlocated states', () => {
	assert.equal(stepPreviewHitIndex(0, 0, 1), -1);
	assert.equal(stepPreviewHitIndex(-1, 0, -1), -1);
	assert.equal(stepPreviewHitIndex(-1, 3, 1), 0);
	assert.equal(stepPreviewHitIndex(-1, 3, -1), 2);
	assert.equal(stepPreviewHitIndex(2, 3, 1), 0);
	assert.equal(stepPreviewHitIndex(0, 3, -1), 2);
	assert.equal(stepPreviewHitIndex(1, 3, 1), 2);
});

test('resolvePreviewHitLine maps hits back to full-document zero-based lines', () => {
	const raw = '---\nProject: X\n---\n# Title\nfind me\nlater find';
	assert.equal(
		resolvePreviewHitLine({ raw, query: 'find', hitIndex: 0 }),
		4,
	);
	assert.equal(
		resolvePreviewHitLine({ raw, query: 'find', hitIndex: 1 }),
		5,
	);

	const crlf = '---\r\nProject: X\r\n---\r\n# Title\r\nfind me';
	assert.equal(
		resolvePreviewHitLine({ raw: crlf, query: 'find', hitIndex: 0 }),
		4,
	);

	const plain = '# A\nfoo bar';
	assert.equal(
		resolvePreviewHitLine({ raw: plain, query: 'foo', hitIndex: 0 }),
		1,
	);

	assert.equal(
		resolvePreviewHitLine({ raw: plain, query: 'foo', hitIndex: -1 }),
		null,
	);
	assert.equal(
		resolvePreviewHitLine({ raw: plain, query: '   ', hitIndex: 0 }),
		null,
	);
	assert.equal(
		resolvePreviewHitLine({ raw: plain, query: 'absent', hitIndex: 0 }),
		null,
	);

	const repeated = 'foo\nfoo\nfoo';
	assert.equal(
		resolvePreviewHitLine({ raw: repeated, query: 'foo', hitIndex: 99 }),
		2,
	);
});

// ---- 最小伪 DOM（只覆盖 applyPreviewSearchHighlight / collectPreviewSearchHits 用到的 API）----

class FakeText {
	constructor(doc, data) {
		this.nodeType = 3;
		this.ownerDocument = doc;
		this.data = data;
		this.parentNode = null;
	}
	get parentElement() {
		return this.parentNode && this.parentNode.nodeType === 1
			? this.parentNode
			: null;
	}
	get textContent() {
		return this.data;
	}
	set textContent(value) {
		this.data = String(value);
	}
	replaceWith(node) {
		const parent = this.parentNode;
		if (!parent) return;
		parent.replaceChild(node, this);
	}
}

class FakeElement {
	constructor(doc, tag, className = '') {
		this.nodeType = 1;
		this.ownerDocument = doc;
		this.tagName = tag.toUpperCase();
		this.className = className;
		this.childNodes = [];
		this.parentNode = null;
	}
	get parentElement() {
		return this.parentNode && this.parentNode.nodeType === 1
			? this.parentNode
			: null;
	}
	get textContent() {
		return this.childNodes.map((child) => child.textContent).join('');
	}
	set textContent(value) {
		this.childNodes = [];
		if (value !== '') {
			this.appendChild(new FakeText(this.ownerDocument, String(value)));
		}
	}
	appendChild(node) {
		if (node.nodeType === 11) {
			for (const child of [...node.childNodes]) this.appendChild(child);
			return node;
		}
		node.parentNode = this;
		this.childNodes.push(node);
		return node;
	}
	replaceChild(newNode, oldNode) {
		const index = this.childNodes.indexOf(oldNode);
		if (index < 0) return oldNode;
		oldNode.parentNode = null;
		if (newNode.nodeType === 11) {
			const children = [...newNode.childNodes];
			newNode.childNodes = [];
			for (const child of children) child.parentNode = this;
			this.childNodes.splice(index, 1, ...children);
		} else {
			newNode.parentNode = this;
			this.childNodes.splice(index, 1, newNode);
		}
		return oldNode;
	}
	normalize() {
		const next = [];
		for (const child of this.childNodes) {
			if (child.nodeType === 1) child.normalize();
			const last = next[next.length - 1];
			if (child.nodeType === 3) {
				if (!child.data) continue;
				if (last && last.nodeType === 3) {
					last.data += child.data;
					continue;
				}
			}
			next.push(child);
		}
		this.childNodes = next;
	}
	matches(token) {
		if (token.startsWith('.')) {
			return this.className.split(/\s+/).includes(token.slice(1));
		}
		return this.tagName.toLowerCase() === token.toLowerCase();
	}
	closest(selector) {
		const tokens = selector
			.split(',')
			.map((part) => part.trim())
			.filter(Boolean);
		let node = this;
		while (node && node.nodeType === 1) {
			if (tokens.some((token) => node.matches(token))) return node;
			node = node.parentNode;
		}
		return null;
	}
	querySelectorAll(selector) {
		const tokens = selector
			.split(',')
			.map((part) => part.trim())
			.filter(Boolean);
		const out = [];
		const walk = (el) => {
			for (const child of el.childNodes) {
				if (child.nodeType !== 1) continue;
				if (tokens.some((token) => child.matches(token))) out.push(child);
				walk(child);
			}
		};
		walk(this);
		return out;
	}
}

class FakeDocument {
	createElement(tag) {
		return new FakeElement(this, tag);
	}
	createTextNode(data) {
		return new FakeText(this, data);
	}
	createDocumentFragment() {
		return {
			nodeType: 11,
			childNodes: [],
			appendChild(node) {
				this.childNodes.push(node);
				return node;
			},
		};
	}
	createTreeWalker(root) {
		const texts = [];
		const collect = (node) => {
			for (const child of node.childNodes) {
				if (child.nodeType === 3) texts.push(child);
				else if (child.nodeType === 1) collect(child);
			}
		};
		collect(root);
		let index = -1;
		return {
			nextNode() {
				index += 1;
				return texts[index] ?? null;
			},
		};
	}
}

function buildDoc() {
	globalThis.NodeFilter = globalThis.NodeFilter ?? { SHOW_TEXT: 4 };
	const doc = new FakeDocument();
	const root = doc.createElement('div');

	const p = doc.createElement('p');
	p.appendChild(doc.createTextNode('Hello world hello'));
	root.appendChild(p);

	const svg = doc.createElement('svg');
	svg.appendChild(doc.createTextNode('hello svg'));
	root.appendChild(svg);

	const mjx = doc.createElement('mjx-container');
	mjx.appendChild(doc.createTextNode('hello math'));
	root.appendChild(mjx);

	const math = doc.createElement('span');
	math.className = 'math';
	math.appendChild(doc.createTextNode('hello math class'));
	root.appendChild(math);

	const script = doc.createElement('script');
	script.appendChild(doc.createTextNode('hello script'));
	root.appendChild(script);

	const style = doc.createElement('style');
	style.appendChild(doc.createTextNode('content: "hello style"'));
	root.appendChild(style);

	const code = doc.createElement('pre');
	code.appendChild(doc.createTextNode('hello code'));
	root.appendChild(code);

	return { doc, root, p, svg, mjx, math, script, style, code };
}

test('applyPreviewSearchHighlight wraps text hits and skips formula/svg/script/style nodes', () => {
	const { doc, root, p, svg, mjx, math, script, style, code } = buildDoc();
	const originalText = root.textContent;

	assert.equal(PREVIEW_SEARCH_HIT_CLASS, 'ioto-note-preview-search-hit');
	applyPreviewSearchHighlight(root, 'hello');

	const hits = collectPreviewSearchHits(root);
	assert.equal(hits.length, 3);
	assert.deepEqual(
		hits.map((hit) => hit.textContent),
		['Hello', 'hello', 'hello'],
	);
	assert.equal(root.textContent, originalText);
	assert.equal(p.querySelectorAll(`.${PREVIEW_SEARCH_HIT_CLASS}`).length, 2);
	assert.equal(code.querySelectorAll(`.${PREVIEW_SEARCH_HIT_CLASS}`).length, 1);
	assert.equal(svg.querySelectorAll(`.${PREVIEW_SEARCH_HIT_CLASS}`).length, 0);
	assert.equal(mjx.querySelectorAll(`.${PREVIEW_SEARCH_HIT_CLASS}`).length, 0);
	assert.equal(math.querySelectorAll(`.${PREVIEW_SEARCH_HIT_CLASS}`).length, 0);
	assert.equal(script.querySelectorAll(`.${PREVIEW_SEARCH_HIT_CLASS}`).length, 0);
	assert.equal(style.querySelectorAll(`.${PREVIEW_SEARCH_HIT_CLASS}`).length, 0);
	assert.equal(doc.createElement('span').ownerDocument, doc);
});

test('applyPreviewSearchHighlight is idempotent and cleans up on empty query', () => {
	const { root } = buildDoc();
	const originalText = root.textContent;

	applyPreviewSearchHighlight(root, 'hello');
	applyPreviewSearchHighlight(root, 'hello');
	assert.equal(collectPreviewSearchHits(root).length, 3);
	assert.equal(root.textContent, originalText);

	applyPreviewSearchHighlight(root, '   ');
	assert.equal(collectPreviewSearchHits(root).length, 0);
	assert.equal(root.textContent, originalText);
});

test('applyPreviewSearchHighlight supports a custom hit class without touching others', () => {
	const { root } = buildDoc();
	applyPreviewSearchHighlight(root, 'hello', 'custom-hit');
	assert.equal(collectPreviewSearchHits(root, 'custom-hit').length, 3);
	assert.equal(collectPreviewSearchHits(root).length, 0);
});
