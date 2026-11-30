/*
 * Change history in the Help (the user's idea, 2026-11-28): CHANGES.md, the same file the releases are written in, is fetched when the
 * Help opens and shown as HTML at the end of it. The same file is used by the UNO Drum Editor and the Sound Pack Builder: keep both copies
 * the same.
 *
 * The Markdown is the simple kind CHANGES.md uses: "# " the file's title (left out: the section has its own), "## x.y" a release,
 * "Released Mon D, YYYY" the line after it (none: not released yet), "### " an item, "- " list items, blank lines between paragraphs,
 * and inline `code`, **bold**, *italic* and [links](https://…). Anything else is shown as plain text (everything is escaped first).
 *
 * Works in the browser (window.UnoChanges) and in Node (require('./changes.js')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UnoChanges = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function inline(t) {
    return esc(t)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  }

  /** CHANGES.md as HTML: each release a <h4> with its date (or "not released yet"), each item a <h5> with its text */
  function toHtml(md) {
    const out = [], lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    let para = [], list = [], release = null;
    const flush = () => {
      // the lines before the first release (the file's introduction) are muted
      if (para.length) { out.push((release === null ? '<p class="muted small">' : '<p>') + inline(para.join(' ')) + '</p>'); para = []; }
      if (list.length) { out.push('<ul>' + list.map(l => '<li>' + inline(l) + '</li>').join('') + '</ul>'); list = []; }
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) { flush(); continue; }
      let m;
      if (/^# /.test(line)) { flush(); continue; } // the file's own title
      if ((m = /^## (.+)$/.exec(line))) {
        flush();
        const next = (lines[i + 1] || '').trim(), date = /^Released\b/i.test(next) ? next : null;
        if (date) i++;
        release = m[1];
        out.push('<h4 class="release">Version ' + inline(release) + ' <span class="muted small">' + (date ? inline(date) : 'not released yet') + '</span></h4>');
        continue;
      }
      if ((m = /^### (.+)$/.exec(line))) { flush(); out.push('<h5>' + inline(m[1]) + '</h5>'); continue; }
      if ((m = /^[-*] (.+)$/.exec(line))) { if (para.length) flush(); list.push(m[1]); continue; }
      if (list.length) flush();
      para.push(line);
    }
    flush();
    return out.join('\n');
  }

  /** fetch CHANGES.md (next to index.html) into the element, once; a message there if it cannot be read */
  let loaded = null;
  function load(el, url = 'CHANGES.md') {
    if (!el || loaded) return loaded;
    loaded = fetch(url, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(md => { el.innerHTML = toHtml(md); })
      .catch(e => { loaded = null; el.innerHTML = '<p class="muted small">The change history could not be loaded (' + esc(String(e.message || e)) + ').</p>'; });
    return loaded;
  }

  return { toHtml, load };
});
