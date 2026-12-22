/* Collapsible headings for blog/newsletter articles and the homepage hero —
   click a heading (or its red triangle) to fold everything under it down to
   the next same-or-higher heading. The mark carries a hover tooltip:
   "Collapse this heading" when open, "Expand this heading" when collapsed.
   Scoped to the first matching container, so it no-ops elsewhere. External
   file so it satisfies script-src 'self'. */
(function () {
  var SEL = ['.post-body', '.article', '.art', '.prose', '.hero', 'main article', 'article .content'];
  var root = null;
  for (var i = 0; i < SEL.length; i++) { root = document.querySelector(SEL[i]); if (root) break; }
  if (!root) return;
  var heads = [].slice.call(root.querySelectorAll('h1, h2, h3'));
  if (!heads.length) return;

  var css =
    '.hcoll{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;' +
    'width:1.25em;height:1.25em;margin-right:.32em;vertical-align:baseline;color:var(--red,#e10600);font-size:1.05rem;' +
    'line-height:1;position:relative}' +
    '.hcoll::before{content:"";display:inline-block;width:0.7em;height:0.7em;background:currentColor;' +
    '-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27%3E%3Cpath d=%27M6 9l6 6 6-6%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/contain no-repeat;' +
    'mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27%3E%3Cpath d=%27M6 9l6 6 6-6%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/contain no-repeat}' +
    '.hcoll[aria-expanded="false"]::before{' +
    '-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27%3E%3Cpath d=%27M9 6l6 6-6 6%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/contain no-repeat;' +
    'mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27%3E%3Cpath d=%27M9 6l6 6-6 6%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/contain no-repeat}' +
    '.hcoll::after{content:attr(data-tip);position:absolute;left:0;top:135%;white-space:nowrap;' +
    'background:var(--ink,#0a0a0a);color:var(--paper,#ffffff);font:500 10px/1.4 var(--font-data,ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace);letter-spacing:.03em;' +
    'padding:3px 7px;border-radius:0;opacity:0;pointer-events:none;transition:opacity .1s;z-index:9999}' +
    '.hcoll:hover::after,.hcoll:focus-visible::after{opacity:1}' +
    '.hcoll-h{cursor:pointer}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var lvl = function (h) { return +h.tagName.charAt(1); };

  heads.forEach(function (h) {
    var l = lvl(h);
    var body = [];
    var n = h.nextElementSibling;
    while (n) {
      if (/^H[1-6]$/.test(n.tagName) && (+n.tagName.charAt(1)) <= l) break;
      body.push(n);
      n = n.nextElementSibling;
    }
    if (!body.length) return; // nothing to fold

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hcoll';
    btn.textContent = '';
    btn.setAttribute('aria-label', 'Toggle this section');
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('data-tip', 'Collapse this heading');
    h.insertBefore(btn, h.firstChild);
    h.classList.add('hcoll-h');

    var collapsed = false;
    function toggle(e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      collapsed = !collapsed;
      for (var i = 0; i < body.length; i++) { body[i].style.display = collapsed ? 'none' : ''; }
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.setAttribute('data-tip', collapsed ? 'Expand this heading' : 'Collapse this heading');
    }
    btn.addEventListener('click', toggle);
    h.addEventListener('click', function (e) {
      if (e.target === btn || btn.contains(e.target)) return; // button handles itself
      if (e.target.closest && e.target.closest('a')) return;  // don't hijack permalink/hanchor links
      toggle(e);
    });
  });
})();
