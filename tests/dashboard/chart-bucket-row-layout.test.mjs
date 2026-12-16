import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

const modal = source('src/ui/chart-bucket-modal.ts');
const css = source('styles.css').replace(/\s+/g, ' ');

function methodBody(signature) {
	const start = modal.indexOf(signature);
	assert.ok(start >= 0, `${signature} not found`);
	const rest = modal.slice(start);
	const next = rest.slice(1).search(/\n\t\S/);
	return next >= 0 ? rest.slice(0, next + 1) : rest;
}

const rowBody = methodBody('private renderRow(');
const labelBody = methodBody('private renderLabel(');

test('renderRow wraps label and source in a vertical text container', () => {
	assert.match(
		rowBody,
		/const text = row\.createDiv\(\{ cls: "ioto-chart-bucket-text" \}\);/,
	);
	assert.match(rowBody, /this\.renderLabel\(text, ref\.label\);/);
	assert.doesNotMatch(
		rowBody,
		/this\.renderLabel\(row,/,
		'label should mount into the text container, not the row',
	);
	const containerIndex = rowBody.indexOf('ioto-chart-bucket-text');
	const sourceBlockIndex = rowBody.indexOf('ioto-chart-bucket-source');
	assert.ok(
		containerIndex >= 0 && sourceBlockIndex > containerIndex,
		'source line is appended after the text container is created',
	);
	assert.match(
		rowBody,
		/text\.createSpan\(\{\s*cls: "ioto-chart-bucket-source",\s*text: source,\s*attr: \{ title: ref\.path \},\s*\}\);/,
	);
	assert.match(
		rowBody,
		/const source = ref\.path \? basename\(ref\.path\) : "";\s*if \(source && source !== ref\.label\)/,
	);
});

test('row title stays reserved for the task status badge', () => {
	const rowTitles = rowBody.match(/row\.setAttr\("title"/g) ?? [];
	assert.equal(
		rowTitles.length,
		1,
		'row-level title must only be set by the status badge block',
	);
	assert.match(
		rowBody,
		/if \(badgeKey\) \{[\s\S]*?row\.setAttr\("title", status\);/,
	);
	assert.doesNotMatch(
		rowBody,
		/\btext\.setAttr\("title"/,
		'the text container must not own a title tooltip',
	);
});

test('renderLabel sets display-name tooltip and keeps highlight marks', () => {
	assert.match(
		labelBody,
		/host\.createSpan\(\{\s*cls: "ioto-chart-bucket-label",\s*attr: \{ title: text \},\s*\}\);/,
	);
	assert.match(labelBody, /splitHighlight\(text, this\.query\)/);
	assert.match(labelBody, /label\.createEl\("mark"/);
});

test('styles place label above source and allow full-width ellipsis', () => {
	assert.match(
		css,
		/\.ioto-chart-bucket-text \{ display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; gap: 2px; \}/,
	);
	assert.match(
		css,
		/\.ioto-chart-bucket-label \{ flex: 0 0 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/,
	);
	assert.doesNotMatch(
		css,
		/\.ioto-chart-bucket-label \{ flex: 1 1 auto;/,
	);
	assert.match(
		css,
		/\.ioto-chart-bucket-source \{ flex: 0 0 auto; max-width: 100%; overflow: hidden; color: var\(--text-muted\); font-size: var\(--font-ui-smaller\); text-overflow: ellipsis; white-space: nowrap; \}/,
	);
	assert.match(
		css,
		/\.ioto-chart-bucket-row \{ display: flex; align-items: center; gap: 8px; padding: 4px 6px;/,
	);
});
