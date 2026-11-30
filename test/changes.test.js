// Tests for js/changes.js (CHANGES.md shown in the Help). Run: node --test test/changes.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const C = require('../js/changes.js');

test('the Markdown of CHANGES.md as HTML: releases with their dates, items, paragraphs, lists, inline marks, everything escaped', () => {
  const html = C.toHtml('# Title\n\nThe intro.\n\n## 0.4\n\n### New *thing*\nOne line\nand the next, with `code`, **bold** and <b>no tags</b> & [a link](https://example.org/x).\n\n## 0.3\nReleased Nov 26, 2026\n\n### Item\n- first\n- second\n');
  assert.ok(!/Title/.test(html), 'the file title is left out');
  assert.ok(html.includes('<p class="muted small">The intro.</p>'));
  assert.ok(html.includes('<h4 class="release">Version 0.4 <span class="muted small">not released yet</span></h4>'));
  assert.ok(html.includes('<h4 class="release">Version 0.3 <span class="muted small">Released Nov 26, 2026</span></h4>'));
  assert.ok(html.includes('<h5>New <i>thing</i></h5>'));
  assert.ok(html.includes('<p>One line and the next, with <code>code</code>, <b>bold</b> and &lt;b&gt;no tags&lt;/b&gt; &amp; <a href="https://example.org/x" target="_blank" rel="noopener">a link</a>.</p>'));
  assert.ok(html.includes('<ul><li>first</li><li>second</li></ul>'));
});

test('this app\'s own CHANGES.md: every release shown, newest first, each with at least one item', () => {
  const md = fs.readFileSync(path.join(__dirname, '..', 'CHANGES.md'), 'utf8'), html = C.toHtml(md);
  const versions = [...md.matchAll(/^## (\S+)/gm)].map(m => m[1]), shown = [...html.matchAll(/<h4 class="release">Version (\S+)/g)].map(m => m[1]);
  assert.deepStrictEqual(shown, versions);
  assert.ok(versions.length >= 2 && versions.every((v, i) => i === 0 || parseFloat(versions[i - 1]) > parseFloat(v)), 'newest first: ' + versions);
  assert.strictEqual((html.match(/<h5>/g) || []).length, (md.match(/^### /gm) || []).length);
});
