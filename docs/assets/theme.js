// Arf docs — theme toggle with persistence, and active-nav marking.
(function () {
  // pages are linked without ".html" (GitHub Pages serves /arf/library for library.html); an old
  // ".html" address from a bookmark or search result is shown in the clean form, without a reload
  if (location.protocol !== 'file:' && /\.html$/.test(location.pathname) && history.replaceState) {
    var clean = location.pathname.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '');
    try { history.replaceState(null, '', clean + location.search + location.hash); } catch (e) {}
  }
  var KEY = 'arf-docs-theme';
  function apply(t) { document.documentElement.setAttribute('data-theme', t); }
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  if (saved) {
    apply(saved);
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    apply('dark');
  }
  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('themeBtn');
    if (btn) btn.addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      var next = cur === 'dark' ? 'light' : 'dark';
      apply(next);
      try { localStorage.setItem(KEY, next); } catch (e) {}
    });
    // mark the current page in the nav
    // compare page names: "", "./", "index" and "index.html" all mean the overview
    var page = function (p) { p = (p || '').split(/[?#]/)[0].split('/').pop().replace(/\.html$/, ''); return p || 'index'; };
    var here = page(location.pathname);
    document.querySelectorAll('.topbar nav a').forEach(function (a) {
      var href = a.getAttribute('href');
      if (href && !/^[a-z]+:/i.test(href) && page(href) === here) {
        a.classList.add('on');
        a.setAttribute('aria-current', 'page');
      }
    });
  });
})();
