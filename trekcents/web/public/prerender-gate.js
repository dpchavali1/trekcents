// Runs right after #root is parsed, before the first paint. index.html and help.html carry the signed-out English
// page pre-rendered for search engines (scripts/prerender.mjs). Keep it on screen only when it is what the app is
// about to show; otherwise empty #root so nobody sees the wrong page flash before the app replaces it:
// - index.html is also the fallback for every app path (/groups/…, /join/…), so the path must match;
// - a browser signed in last time (monisplit.signedIn, see src/auth/session.tsx) will show its groups;
// - a Hindi or Telugu visitor gets the translated app (same choice as initLanguage in src/i18n/index.ts).
// The saved theme is applied here too, so the kept page does not flash in the wrong colours.
(function () {
  var root = document.getElementById('root');
  var keep = !!root && root.getAttribute('data-prerendered') === location.pathname;
  try {
    var theme = localStorage.getItem('trekcents.theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
    if (localStorage.getItem('monisplit.signedIn')) keep = false;
    var saved = localStorage.getItem('trekcents.lang');
    var lang = saved === 'en' || saved === 'hi' || saved === 'te' ? saved : (navigator.language || '').slice(0, 2);
    if (lang === 'hi' || lang === 'te') keep = false;
  } catch (e) { /* storage unavailable: decide on the path alone */ }
  if (root && !keep) root.innerHTML = '';
})();
