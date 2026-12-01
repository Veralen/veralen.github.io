// Builds the site into docs/ from content/abyss.md, site.config.json and src/style.css.
// Usage:  node build.mjs            build once
//         node build.mjs --serve    build, then serve docs/ at http://localhost:4173
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapSvg, BOUNDS } from './src/map.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, 'docs');
const cfg = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));
// Side notes: the real events behind points in the story. Each note names a phrase
// in the story (its first appearance becomes the link) and the sources for it.
const notesFile = join(root, 'content', 'notes.json');
const NOTES = existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, 'utf8')) : [];
// Where and when each scene happens, for the map in the side menu.
const placesFile = join(root, 'content', 'places.json');
const PLACES = existsSync(placesFile) ? JSON.parse(readFileSync(placesFile, 'utf8')).scenes : {};
const at = p => p ? ` data-lon="${p.lon}" data-lat="${p.lat}" data-place="${esc(p.place)}" data-when="${esc(p.when)}"` : '';
// Sets the theme before the page paints, so there is no flash of the wrong one.
const THEME_SCRIPT = `<script>(()=>{let t;try{t=localStorage.getItem('theme')}catch(e){}if(!t)t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t})()</script>`;
const HIDE = new Set((cfg.story.hideSections || []).map(s => s.toLowerCase()));

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Straight quotes to curly ones, so the page is consistent whatever was typed.
const curl = s => s
  .replace(/(^|[\s(\[—–])"/g, '$1“')
  .replace(/"/g, '”')
  .replace(/(\w)'(\w)/g, '$1’$2')
  .replace(/(^|[\s(\[“])'/g, '$1‘')
  .replace(/'/g, '’');

const inline = s => esc(curl(s))
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/\*(.+?)\*/g, '<em>$1</em>');

const pngSize = file => {
  const b = readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

const ORDINAL = { 'Part One': 'part-1', 'Part Two': 'part-2', 'Part Three': 'part-3' };

function renderStory(md) {
  const blocks = md.replace(/\r/g, '').split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  const html = [];
  const toc = [];
  let title = 'Untitled';
  let standfirst = '';
  let open = { section: false, scene: false };
  let used = new Set();
  const uid = base => { let id = base, n = 2; while (used.has(id)) id = `${base}-${n++}`; used.add(id); return id; };
  const closeScene = () => { if (open.scene) { html.push('</section>'); open.scene = false; } };
  const closeSection = () => { closeScene(); if (open.section) { html.push('</div></section>'); open.section = false; } };

  // Mark the first appearance of each note's phrase. The marks are control
  // characters, which pass through escaping and are turned into links at the end.
  const cited = [];
  const seen = new Set();
  const mark = block => {
    for (const n of NOTES) {
      if (seen.has(n.id)) continue;
      const i = block.indexOf(n.anchor);
      if (i < 0) continue;
      seen.add(n.id); cited.push(n);
      block = `${block.slice(0, i)}\u0001${n.id}\u0002${n.anchor}\u0003${block.slice(i + n.anchor.length)}`;
    }
    return block;
  };
  let hiding = false;
  let scenePlace = null;
  let inStory = false;
  let notesPlaced = false;
  const placeNotes = () => { if (!notesPlaced && NOTES.length) { closeSection(); html.push('<!--NOTES-->'); notesPlaced = true; } };

  for (let block of blocks) {
    if (block.startsWith('# ')) { title = block.slice(2).trim(); continue; }

    if (block.startsWith('## ')) {
      closeSection();
      const raw = block.slice(3).replace(/:\s*$/, '').trim();
      const [label, name] = raw.includes(':') ? raw.split(/:\s*/, 2) : [null, raw];
      inStory = Boolean(ORDINAL[label]);
      // The notes go where the story ends: before the first section after the parts.
      if (!inStory) placeNotes();
      hiding = HIDE.has(name.toLowerCase());
      if (hiding) continue;
      const cls = ORDINAL[label] || 'apparatus';
      const id = uid(slug(label ? label : name));
      toc.push({ id, label, name, scenes: [] });
      html.push(`<section class="part ${cls}" id="${id}"><div class="wrap">`);
      html.push(label
        ? `<header class="part-head"><p class="part-no">${esc(label)}</p><h2>${esc(name)}</h2></header>`
        : `<header class="part-head"><h2>${esc(name)}</h2></header>`);
      open.section = true;
      continue;
    }

    if (hiding) continue;
    if (inStory && !block.startsWith('#') && !block.startsWith('![')) block = mark(block);

    if (block.startsWith('### ')) {
      closeScene();
      const name = block.slice(4).trim();
      const id = uid(slug(name));
      if (toc.length) toc.at(-1).scenes.push({ id, name });
      scenePlace = inStory ? PLACES[name] : null;
      if (inStory && !scenePlace) console.warn(`no place for scene: ${name}`);
      html.push(`<section class="scene" id="${id}"${at(scenePlace)}><h3>${inline(name)}</h3>`);
      open.scene = true;
      continue;
    }

    const fig = block.match(/^!\[(.*?)\]\((\S+?)\s+"(.*)"\)$/s);
    if (fig) {
      const [, alt, src, caption] = fig;
      const { w, h } = pngSize(join(root, 'content', src));
      html.push(`<figure><img src="${esc(src)}" alt="${esc(alt)}" width="${w}" height="${h}" loading="lazy"><figcaption>${esc(curl(caption))}</figcaption></figure>`);
      continue;
    }

    if (block.startsWith('- ')) {
      const items = block.split(/\n(?=- )/).map(i => `<li>${inline(i.slice(2).trim())}</li>`);
      html.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // A paragraph that is italic from end to end is something a character reads:
    // a model's answer, a message, a line on a board. It is set as a document.
    const whole = block.match(/^\*([^*]+)\*$/);
    if (whole) { html.push(`<p class="doc">${esc(curl(whole[1]))}</p>`); continue; }

    const place = block.match(/^\*\*([^*]+)\*\*\s*(.*)$/s);
    if (place) { const stop = scenePlace && scenePlace.datelines && scenePlace.datelines[place[1]]; if (inStory && scenePlace && scenePlace.datelines && !stop) console.warn(`no place for dateline: ${place[1]}`); html.push(`<p class="dateline"${at(stop)}><span class="place">${esc(curl(place[1]))}</span> ${inline(place[2])}</p>`); continue; }

    if (!open.section && !standfirst) standfirst = block;
    html.push(`<p>${inline(block)}</p>`);
  }
  closeSection();
  placeNotes();
  for (const n of NOTES) if (!seen.has(n.id)) console.warn(`note "${n.id}": phrase not found in the story: ${n.anchor}`);
  const link = l => `<li><a href="${esc(l.url)}" rel="noopener">${esc(l.label)}</a></li>`;
  const notesHtml = !cited.length ? '' : `<section class="part apparatus" id="real-events"><div class="wrap">
<header class="part-head"><h2>What is real</h2></header>
<p>${esc(curl(cfg.story.notesIntro || ''))}</p>
<ol class="notes">
${cited.map(n => `<li id="note-${n.id}" class="note"><h3>${esc(curl(n.title))}</h3>
<p>${inline(n.body)}</p>${n.story ? `
<p class="in-story"><span>In the story</span> ${inline(n.story)}</p>` : ''}
<ul class="sources">${(n.links || []).map(link).join('')}</ul></li>`).join('\n')}
</ol>
</div></section>`;
  if (cited.length) {
    const at = toc.findIndex(t => !t.label);
    toc.splice(at < 0 ? toc.length : at, 0, { id: 'real-events', label: null, name: 'What is real', scenes: [] });
  }
  const body = html.join('\n')
    .replace('<!--NOTES-->', () => notesHtml)
    .replace(/\u0001([\w-]+)\u0002([\s\S]*?)\u0003/g, '<a class="ref" href="#note-$1" data-note="$1">$2</a>');
  return { title, body, toc };
}

const head = ({ title, description, path, depth }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="author" content="${esc(cfg.author)}">
<link rel="canonical" href="${cfg.baseUrl}/${path}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${cfg.baseUrl}/${path}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%23f5f1e8'/%3E%3Ccircle cx='16' cy='16' r='8' fill='%2308090b'/%3E%3C/svg%3E">
${THEME_SCRIPT}${cfg.goatcounter ? `
<script data-goatcounter="${esc(cfg.goatcounter)}" async src="https://gc.zgo.at/count.js"></script>` : ''}
<link rel="stylesheet" href="${'../'.repeat(depth)}assets/style.css">
</head>`;

const THEME_BUTTON = `<button type="button" class="theme-toggle" aria-label="Switch between light and dark"></button>
<script>
(() => {
  const b = document.querySelector('.theme-toggle');
  const root = document.documentElement;
  const label = () => { b.textContent = root.dataset.theme === 'dark' ? 'Light' : 'Dark'; };
  label();
  b.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('theme', root.dataset.theme); } catch (e) {}
    label();
    document.dispatchEvent(new Event('themechange'));
  });
})();
</script>`;

function storyPage(md) {
  const { title, body, toc } = renderStory(md);
  const parts = toc.filter(t => t.label);
  const nav = toc.map(t => `<li><a href="#${t.id}">${t.label ? `<span>${esc(t.label)}</span> ` : ''}${esc(t.name)}</a></li>`).join('');
  const words = md.replace(/!\[.*?\)\s/gs, '').split(/\s+/).length;
  const minutes = Math.round(words / 240 / 5) * 5;
  return `${head({ title: `${title} · ${cfg.siteTitle}`, description: cfg.story.description, path: `${cfg.story.slug}/`, depth: 1 })}
<body class="story" id="top-of-page">
${THEME_BUTTON}
<button type="button" class="side-toggle" aria-controls="side" aria-expanded="false">Contents</button>
<aside class="side" id="side">
  <div class="locator">
    ${mapSvg()}
    <p class="loc-place">${esc(title)}</p>
    <p class="loc-when">${esc(cfg.story.span || '')}</p>
    <p class="loc-coord">&nbsp;</p>
  </div>
  <nav aria-label="Scenes">
    <ol class="side-nav">
${toc.map(t => `      <li><a class="side-part" href="#${t.id}">${t.label ? `<span>${esc(t.label)}</span> ` : ''}${esc(t.name)}</a>${t.label && t.scenes.length ? `
        <ol>${t.scenes.map(s => `<li><a href="#${s.id}">${esc(s.name)}</a></li>`).join('')}</ol>` : ''}</li>`).join('\n')}
    </ol>
  </nav>
</aside>
<header class="hero">
  <div class="wrap">
    <p class="site"><a href="../">${esc(cfg.siteTitle)}</a></p>
    <p class="kicker">${esc(cfg.story.kicker)} · ${esc(cfg.story.date)} · about ${minutes} minutes</p>
    <h1>${esc(title)}</h1>
    <p class="standfirst">${esc(cfg.story.description)}</p>
    <nav aria-label="Contents"><ol>${nav}</ol></nav>
  </div>
</header>
<main>
${body}
</main>
<footer class="foot">
  <div class="wrap">
    <p>${esc(title)}, by ${esc(cfg.author)}. ${parts.length} parts, about ${Math.round(words / 500) * 500} words.</p>
    <p><a href="#top-of-page">Back to the top</a> · <a href="../">${esc(cfg.siteTitle)}</a></p>
  </div>
</footer>
<aside class="pane" id="pane" hidden aria-label="The real event behind this passage">
  <button type="button" class="pane-close">Close</button>
  <p class="pane-kicker">What is real</p>
  <div class="pane-body"></div>
</aside>
<script>
// Fixed panels sit outside the parts, so they borrow the colours of the part being read.
const tint = (panel, from) => {
  const cs = getComputedStyle(from.closest('.part') || document.documentElement);
  for (const v of ['--bg', '--ink', '--quiet', '--rule', '--accent']) panel.style.setProperty(v, cs.getPropertyValue(v));
};
// Counts how far readers get: one event the first time a visit reaches each part and
// the end, and one per note opened. No cookies; nothing is sent if the counter is blocked.
const track = name => {
  const key = 'counted:' + name;
  try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch (e) {}
  let tries = 0;
  const send = () => {
    if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: name, title: name, event: true });
    else if (tries++ < 10) setTimeout(send, 1000);
  };
  send();
};
(() => {
  const side = document.getElementById('side');
  const toggle = document.querySelector('.side-toggle');
  const svg = side.querySelector('.map');
  const here = svg.querySelector('.here');
  const trail = svg.querySelector('.trail');
  const [placeEl, whenEl, coordEl] = ['.loc-place', '.loc-when', '.loc-coord'].map(s => side.querySelector(s));
  const rest = { place: placeEl.textContent, when: whenEl.textContent };
  const W = ${BOUNDS.lon1 - BOUNDS.lon0}, H = ${((BOUNDS.lat1 - BOUNDS.lat0) * BOUNDS.stretch).toFixed(1)};
  const xy = el => [el.dataset.lon - ${BOUNDS.lon0}, (${BOUNDS.lat1} - el.dataset.lat) * ${BOUNDS.stretch}];
  // A stop is anything with a place: a scene, or a paragraph that opens somewhere new.
  // The sections after the story are stops with no place, so the map goes quiet there.
  const stops = [...document.querySelectorAll('main [data-lon], main section.apparatus, header.hero')];
  const seen = new Set();
  for (const el of stops) {
    if (!el.dataset.lon) continue;
    const [x, y] = xy(el), key = Math.round(x) + ',' + Math.round(y);
    if (seen.has(key)) continue;
    seen.add(key);
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 1.4);
    svg.querySelector('.stops').append(c);
  }
  const links = new Map([...side.querySelectorAll('nav a')].map(a => [a.getAttribute('href').slice(1), a]));
  const fmt = (v, pos, neg) => Math.abs(v).toFixed(2) + '\\u00b0' + (v >= 0 ? pos : neg);
  let current = null;
  const show = el => {
    current = el;
    const part = el.closest('.part');
    if (part && /^part-(two|three)$/.test(part.id)) track('abyss: reached ' + part.id.replace('-', ' '));
    if (part && part.classList.contains('apparatus')) track('abyss: reached the end');
    tint(side, el);
    document.querySelectorAll('.side-toggle, .theme-toggle').forEach(b => tint(b, el));
    const placed = Boolean(el.dataset.lon);
    here.hidden = !placed;
    if (placed) {
      const [x, y] = xy(el);
      here.querySelector('.dot').setAttribute('cx', x); here.querySelector('.dot').setAttribute('cy', y);
      here.querySelector('.ring').setAttribute('cx', x); here.querySelector('.ring').setAttribute('cy', y);
      here.querySelector('.cross').setAttribute('d', 'M0 ' + y + 'H' + W + 'M' + x + ' 0V' + H);
      const lon = +el.dataset.lon > 180 ? el.dataset.lon - 360 : +el.dataset.lon;
      placeEl.textContent = el.dataset.place;
      whenEl.textContent = el.dataset.when;
      coordEl.textContent = fmt(+el.dataset.lat, 'N', 'S') + '  ' + fmt(lon, 'E', 'W');
      trail.setAttribute('points', stops.slice(0, stops.indexOf(el) + 1).filter(s => s.dataset.lon).slice(-4).map(s => xy(s).join(',')).join(' '));
    } else {
      placeEl.textContent = rest.place; whenEl.textContent = rest.when; coordEl.innerHTML = '&nbsp;';
      trail.setAttribute('points', '');
    }
    const section = el.matches('section') ? el : el.closest('section.scene');
    side.querySelectorAll('nav a.current').forEach(a => a.classList.remove('current'));
    const link = section && links.get(section.id);
    if (link) {
      link.classList.add('current');
      const top = link.offsetTop - side.clientHeight / 2;
      if (link.offsetTop < side.scrollTop + 200 || link.offsetTop > side.scrollTop + side.clientHeight - 40) side.scrollTop = top;
    }
  };
  let queued = false;
  const update = () => {
    queued = false;
    const line = innerHeight * 0.4;
    let el = stops[0];
    for (const s of stops) { if (s.getBoundingClientRect().top <= line) el = s; else break; }
    if (el !== current) show(el);
  };
  // The two floating buttons get out of the way while reading down, and come back on the way up.
  let lastY = scrollY;
  addEventListener('scroll', () => {
    const y = scrollY;
    if (Math.abs(y - lastY) > 6) {
      document.body.classList.toggle('reading', y > lastY && y > 200 && !side.classList.contains('open'));
      lastY = y;
    }
    if (!queued) { queued = true; requestAnimationFrame(update); }
  }, { passive: true });
  addEventListener('resize', update);
  document.addEventListener('themechange', () => { if (current) show(current); });
  update();
  const setOpen = open => { side.classList.toggle('open', open); toggle.setAttribute('aria-expanded', open); };
  toggle.addEventListener('click', () => setOpen(!side.classList.contains('open')));
  side.addEventListener('click', e => { if (e.target.closest('nav a')) setOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setOpen(false); });
})();
(() => {
  const pane = document.getElementById('pane');
  const body = pane.querySelector('.pane-body');
  let from = null;
  const clear = () => document.querySelectorAll('a.ref.current').forEach(a => a.classList.remove('current'));
  const close = () => {
    pane.classList.remove('open');
    clear();
    setTimeout(() => { if (!pane.classList.contains('open')) pane.hidden = true; }, 200);
    if (from) from.focus({ preventScroll: true });
    from = null;
  };
  document.addEventListener('click', e => {
    const ref = e.target.closest('a.ref');
    if (ref) {
      const note = document.getElementById('note-' + ref.dataset.note);
      if (!note) return;
      e.preventDefault();
      if (ref.classList.contains('current')) { close(); return; }
      clear();
      ref.classList.add('current');
      tint(pane, ref);
      track('abyss: note ' + ref.dataset.note);
      body.innerHTML = note.innerHTML;
      from = ref;
      pane.hidden = false;
      pane.scrollTop = 0;
      requestAnimationFrame(() => pane.classList.add('open'));
      return;
    }
    if (pane.classList.contains('open') && (e.target.closest('.pane-close') || !e.target.closest('#pane'))) close();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && pane.classList.contains('open')) close(); });
})();
</script>
</body>
</html>
`;
}

function homePage() {
  const items = cfg.writing.map(w => `<li>
      <a href="${esc(w.href)}">${esc(w.title)}</a>
      <p class="meta">${esc(w.kind)} · ${esc(w.date)}</p>
      ${w.note ? `<p class="note">${esc(w.note)}</p>` : ''}
    </li>`).join('\n');
  return `${head({ title: cfg.siteTitle, description: cfg.tagline, path: '', depth: 0 })}
<body class="home">
${THEME_BUTTON}
<main class="wrap">
  <h1>${esc(cfg.siteTitle)}</h1>
  <p class="tagline">${esc(cfg.tagline)}</p>
  <h2>Writing</h2>
  <ul class="writing">
${items}
  </ul>
</main>
</body>
</html>
`;
}

function notFound() {
  return `${head({ title: `Not found · ${cfg.siteTitle}`, description: cfg.tagline, path: '404.html', depth: 0 }).replace('href="assets/', 'href="/assets/')}
<body class="home">
<main class="wrap">
  <h1>Nothing here</h1>
  <p class="tagline">That page does not exist. <a href="/">Go to the front page.</a></p>
</main>
</body>
</html>
`;
}

function build() {
  rmSync(out, { recursive: true, force: true });
  const storyDir = join(out, cfg.story.slug);
  mkdirSync(join(storyDir, 'figures'), { recursive: true });
  mkdirSync(join(out, 'assets'), { recursive: true });
  const md = readFileSync(join(root, 'content', 'abyss.md'), 'utf8');
  writeFileSync(join(storyDir, 'index.html'), storyPage(md));
  writeFileSync(join(out, 'index.html'), homePage());
  writeFileSync(join(out, '404.html'), notFound());
  writeFileSync(join(out, '.nojekyll'), '');
  copyFileSync(join(root, 'src', 'style.css'), join(out, 'assets', 'style.css'));
  for (const f of readdirSync(join(root, 'content', 'figures'))) {
    copyFileSync(join(root, 'content', 'figures', f), join(storyDir, 'figures', f));
  }
  console.log(`built docs/ (${readdirSync(join(storyDir, 'figures')).length} figures)`);
}

function serve(port = 4173) {
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
  createServer((req, res) => {
    let file = join(out, decodeURIComponent(req.url.split('?')[0]));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!file.startsWith(out) || !existsSync(file)) { res.writeHead(404, { 'content-type': types['.html'] }); res.end(readFileSync(join(out, '404.html'))); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  }).listen(port, '127.0.0.1', () => console.log(`serving docs/ at http://localhost:${port}`));
}

build();
if (process.argv.includes('--serve')) serve();
