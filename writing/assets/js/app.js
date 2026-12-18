/* ============================================================================
   The engine. You shouldn't need to edit this file to add entries —
   everything lives in entries.js.

   What happens here:
     1. entries are sorted newest-first and rendered into the feed
     2. the three timeline dials (year / month / day) are built. They all read
        the same continuous position, but each reel holds a different number
        of cells, so they travel at different rates — the year reel barely
        creeps while the day reel ticks over on every entry.
     3. #backdrop is painted with one tall gradient containing every entry's
        colour, positioned at that entry's place in the page, so each colour
        genuinely fades into the next as you scroll
     4. deep links (#slug), lightbox and filters are wired up
   ============================================================================ */

(function () {
  'use strict';

  /* ── the colour behind the hero, before the first entry takes over ── */
  const HERO_BG = '#e6e2dc';

  const KINDS = {
    'photos':      { label: 'Photos' },
    'photo-essay': { label: 'Photos + Writing' },
    'writing':     { label: 'Writing' },
    'quote':       { label: 'Quote' },
    'music':       { label: 'Music' },
  };

  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  const LINK_ICON =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
    'stroke-width="1.8" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M9.6 14.4l4.8-4.8"/>' +
    '<path d="M12.7 7.6l1.7-1.7a3.2 3.2 0 014.5 4.5l-1.7 1.7"/>' +
    '<path d="M11.3 16.4l-1.7 1.7a3.2 3.2 0 01-4.5-4.5l1.7-1.7"/></svg>';

  const $  = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wantedHash   = location.hash.replace(/^#/, '');

  const feed      = $('#feed');
  const backdrop  = $('#backdrop');
  const readout   = $('#dialReadout');
  const railMap   = $('#railMap');
  const reels     = { year: $('#reelYear'), month: $('#reelMonth'), day: $('#reelDay') };

  let entries   = [];   // { data, el, slug }
  let visible   = [];   // subset currently shown
  let activeIdx = -1;   // -1 while we're up in the hero with nothing to point at
  let filter    = 'all';

  /* Set when something has moved the page behind the scroll-spy's back, so
     that the next pass rewrites the address bar even if it lands on the
     entry it already thought we were on. */
  let activeStale = false;

  /* while a jump is animating we still move the dials, but we stop the
     scroll-spy from rewriting the address bar — otherwise the hash flickers
     through every entry the scroll passes on the way */
  let hashLockUntil = 0;
  /* Chrome scrolls to whatever #fragment the address holds once the page
     finishes loading, so the address isn't touched until after that. */
  let pageLoaded = document.readyState === 'complete';
  if (!pageLoaded) window.addEventListener('load', function () {
    setTimeout(function () { pageLoaded = true; }, 0);
  }, { once: true });
  const hashLocked = () => !pageLoaded || Date.now() < hashLockUntil || scrub.dragging;

  /* ======================================================================
     small helpers
     ====================================================================== */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function slugify(s) {
    return String(s).toLowerCase().trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function parseDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return { y: 0, m: 0, d: 0, bad: true };
    return { y: +m[1], m: +m[2], d: +m[3] };
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /* deterministic pseudo-random, so generated art is stable per seed */
  function seedOf(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let a = seed;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Abstract stand-in for a photo you haven't added yet. Hues come from a
     narrow earth band — stone, moss, dry grass, rust — so a placeholder sits
     in the same world as everything else instead of looking like a filter. */
  const EARTH_HUES = [26, 34, 44, 74, 96, 150, 198];

  function placeholderArt(seedStr) {
    const r = rng(seedOf(seedStr));
    const base = EARTH_HUES[Math.floor(r() * EARTH_HUES.length)];
    const blobs = [];
    for (let i = 0; i < 5; i++) {
      const hue = (base + (r() - 0.5) * 36 + 360) % 360;
      blobs.push(
        '<circle cx="' + (60 + r() * 480).toFixed(0) +
        '" cy="' + (60 + r() * 630).toFixed(0) +
        '" r="' + (110 + r() * 180).toFixed(0) +
        '" fill="hsl(' + hue.toFixed(0) + ',' + (15 + r() * 17).toFixed(0) +
        '%,' + (60 + r() * 24).toFixed(0) + '%)"/>'
      );
    }
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 750">' +
        '<defs><filter id="b" x="-30%" y="-30%" width="160%" height="160%">' +
          '<feGaussianBlur stdDeviation="62"/></filter></defs>' +
        '<rect width="600" height="750" fill="hsl(' + base + ',13%,79%)"/>' +
        '<g filter="url(#b)">' + blobs.join('') + '</g>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function imgSrc(src, seed) {
    if (!src || /^placeholder:/i.test(src)) {
      return placeholderArt(src ? src.replace(/^placeholder:/i, '') : seed);
    }
    return src;
  }

  /* Spotify share link -> embeddable player URL */
  function spotifyEmbed(url) {
    const m = /(?:open\.spotify\.com\/(?:intl-\w+\/)?|spotify:)(track|album|playlist|episode|show|artist)[/:]([A-Za-z0-9]+)/.exec(String(url));
    if (!m) return null;
    return 'https://open.spotify.com/embed/' + m[1] + '/' + m[2] + '?utm_source=generator&theme=0';
  }

  /* ======================================================================
     build the entry list
     ====================================================================== */

  function prepare() {
    const raw = Array.isArray(window.ENTRIES) ? window.ENTRIES.slice() : [];

    raw.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    const used = Object.create(null);

    entries = raw.map(function (data, i) {
      let slug = data.slug ? slugify(data.slug)
               : slugify((data.title || (KINDS[data.type] || {}).label || 'entry') + '-' + (data.date || i));
      if (!slug) slug = 'entry-' + (i + 1);
      while (used[slug]) slug = slug + '-2';
      used[slug] = true;
      return { data: data, slug: slug, el: null };
    });
  }

  /* ======================================================================
     render one entry
     ====================================================================== */

  function galleryHTML(photos, cols, seed) {
    if (!photos || !photos.length) return '';
    const n = clamp(cols || (photos.length === 1 ? 1 : 2), 1, 3);
    const shots = photos.map(function (p, i) {
      const src = imgSrc(p.src, seed + '-' + i);
      return '<figure class="shot" data-full="' + esc(src) + '" data-cap="' + esc(p.caption || p.alt || '') + '">' +
               '<img src="' + esc(src) + '" alt="' + esc(p.alt || '') + '" loading="lazy" decoding="async">' +
               (p.caption ? '<figcaption>' + esc(p.caption) + '</figcaption>' : '') +
             '</figure>';
    }).join('');
    return '<div class="gallery cols-' + n + '">' + shots + '</div>';
  }

  function proseHTML(body, dropcap) {
    if (!body) return '';
    return '<div class="prose' + (dropcap ? ' dropcap' : '') + '">' + window.md.render(body) + '</div>';
  }

  function headHTML(e, slug) {
    const kind = KINDS[e.type] || { label: e.type || 'Entry' };
    const d = parseDate(e.date);
    const pretty = d.bad ? '' : MONTHS[d.m - 1] + ' ' + d.d + ', ' + d.y;
    const tags = (e.tags || []).map(function (t) {
      return '<span class="e-tag">' + esc(t) + '</span>';
    }).join('');
    return '<div class="e-head">' +
             '<span class="e-meta">' +
               '<span class="e-kind">' + esc(kind.label) + '</span>' +
               (pretty ? '<time datetime="' + esc(e.date) + '">' + pretty + '</time>' : '') +
               tags +
             '</span>' +
             '<button class="e-link" data-slug="' + esc(slug) + '" ' +
                     'title="Copy a link straight to this entry" ' +
                     'aria-label="Copy link to this entry">' + LINK_ICON + '</button>' +
           '</div>';
  }

  function renderEntry(item) {
    const e = item.data;
    const sec = document.createElement('section');
    sec.className = 'entry';
    sec.id = item.slug;
    sec.dataset.bg = e.bg || HERO_BG;
    sec.dataset.type = e.type || 'writing';

    let inner = headHTML(e, item.slug);

    if (e.place) inner += placeHTML(e.place);

    /* Still sealed: show the lock instead of the entry. The title, date and
       tags above are all anyone gets until the password turns up. */
    if (e.secret && item.openBody == null) {
      if (e.title) inner += '<h2 class="e-title">' + esc(e.title) + '</h2>';
      inner += lockHTML(item);
      sec.innerHTML = inner;
      sec.classList.add('is-locked');
      item.el = sec;
      return sec;
    }

    /* An entry that was locked keeps its writing in item.openBody once the
       password has turned it back into words. */
    const body = item.openBody != null ? item.openBody : e.body;

    if (e.type === 'quote') {
      inner += '<blockquote class="quote">' +
                 '<p class="quote-text">' + window.md.fmt(e.quote || '') + '</p>' +
                 (e.by ? '<p class="quote-by">&mdash; ' + esc(e.by) + '</p>' : '') +
               '</blockquote>';
      if (body) inner += '<div class="prose quote-note">' + window.md.render(body) + '</div>';

    } else if (e.type === 'photos') {
      if (e.title) inner += '<h2 class="e-title">' + esc(e.title) + '</h2>';
      inner += galleryHTML(e.photos, e.cols, item.slug);

    } else if (e.type === 'photo-essay') {
      if (e.title) inner += '<h2 class="e-title">' + esc(e.title) + '</h2>';
      inner += '<div class="essay' + (e.flip ? ' flip' : '') + '">' +
                 galleryHTML(e.photos, e.cols, item.slug) +
                 proseHTML(body, e.dropcap) +
               '</div>';

    } else if (e.type === 'music') {
      if (e.title) inner += '<h2 class="e-title">' + esc(e.title) + '</h2>';
      const embed = spotifyEmbed(e.spotify);
      let player;
      if (embed) {
        player = '<iframe class="music-embed" src="' + esc(embed) + '" title="' + esc((e.title || 'Spotify') + ' \u2014 Spotify player') + '" ' +
                 'loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>';
      } else if (e.soundcloud) {
        /* Just a card to begin with. The real player is a heavy iframe and
           there are dozens of tracks on this page, so one only gets built
           when someone actually asks to hear something. */
        player = '<button class="music-card" data-sc="' + esc(e.soundcloud) + '" ' +
                         'data-title="' + esc(e.track || e.title || '') + '">' +
                   '<span class="mc-art" aria-hidden="true"></span>' +
                   '<span class="mc-track">' + esc(e.track || e.title || 'Untitled') + '</span>' +
                   '<span class="mc-artist">' + esc(e.artist || '') +
                     (e.length ? ' &middot; ' + esc(e.length) : '') + '</span>' +
                   '<span class="mc-cta">Play &#9654;</span>' +
                 '</button>';
      } else {
        player = '<a class="music-card" href="' + esc(e.link || '#') + '" target="_blank" rel="noopener noreferrer">' +
                   '<span class="mc-art" aria-hidden="true"></span>' +
                   '<span class="mc-track">' + esc(e.track || e.title || 'Untitled') + '</span>' +
                   '<span class="mc-artist">' + esc(e.artist || '') + '</span>' +
                   '<span class="mc-cta">Listen &nearr;</span>' +
                 '</a>';
      }
      inner += '<div class="music">' + player + proseHTML(body, e.dropcap) + '</div>';

    } else {
      if (e.title) inner += '<h2 class="e-title">' + esc(e.title) + '</h2>';
      inner += proseHTML(body, e.dropcap);
    }

    if (e.source && e.source.url) {
      inner += '<p class="e-source">First posted on ' +
                 '<a href="' + esc(e.source.url) + '" target="_blank" rel="noopener noreferrer">' +
                   esc(e.source.name || 'the original') +
                 '</a></p>';
    }

    sec.innerHTML = inner;
    item.el = sec;
    return sec;
  }

  /* ======================================================================
     LOCKED ENTRIES
     The writing lives encrypted in the data file. A password turns it back
     into words here in the browser; nothing is sent anywhere. Unlocking one
     entry unlocks its tag-mates too, and that's remembered for the rest of
     the browser session so a password is only typed once.
     ====================================================================== */

  const KEYSTORE = 'gg-writing-keys';

  function savedKeys() {
    try { return JSON.parse(sessionStorage.getItem(KEYSTORE)) || {}; }
    catch (err) { return {}; }
  }

  function rememberKey(tags, password) {
    try {
      const keys = savedKeys();
      (tags && tags.length ? tags : ['locked']).forEach(function (t) { keys[t] = password; });
      sessionStorage.setItem(KEYSTORE, JSON.stringify(keys));
    } catch (err) { /* private browsing; just don't remember it */ }
  }

  function lockHTML(item) {
    const tags = item.data.tags || [];
    const named = tags.length ? tags.join(', ') : 'private';
    if (!window.lock || !window.lock.available) {
      return '<div class="lock"><p class="lock-note">This entry is locked, and this ' +
             'browser is too old to unlock it.</p></div>';
    }
    return '<form class="lock" data-slug="' + esc(item.slug) + '">' +
             '<p class="lock-head"><span class="lock-icon" aria-hidden="true"></span>' +
               'Locked &mdash; ' + esc(named) + '</p>' +
             '<p class="lock-note">' + esc(item.data.hint || 'Ask me for the password.') + '</p>' +
             '<div class="lock-row">' +
               '<label class="lock-label" for="pw-' + esc(item.slug) + '">Password</label>' +
               '<input class="lock-input" id="pw-' + esc(item.slug) + '" type="password" ' +
                      'autocomplete="off" spellcheck="false">' +
               '<button class="lock-go" type="submit">Unlock</button>' +
             '</div>' +
             '<p class="lock-error" role="alert"></p>' +
           '</form>';
  }

  /* Re-render one entry where it stands, for when it stops being locked. */
  function refreshEntry(item) {
    const old = item.el;
    const hidden = old.style.display;   // a filter may be hiding it; keep it hidden
    const fresh = renderEntry(item);
    fresh.style.display = hidden;
    old.replaceWith(fresh);
    fresh.classList.add('in');          // it's already on screen; don't re-animate
    relayout();
  }

  function tryUnlock(item, password) {
    return window.lock.open(item.data.secret, password).then(function (text) {
      item.openBody = text;
      rememberKey(item.data.tags, password);
      refreshEntry(item);
      /* anything else behind the same password opens at the same time */
      entries.forEach(function (other) {
        if (other !== item && other.data.secret && other.openBody == null) {
          window.lock.open(other.data.secret, password).then(function (t) {
            other.openBody = t;
            refreshEntry(other);
          }).catch(function () { /* different password; leave it shut */ });
        }
      });
    });
  }

  /* On load, retry whatever passwords this session already knows. */
  function reopenRemembered() {
    const keys = savedKeys();
    if (!Object.keys(keys).length || !window.lock || !window.lock.available) return;
    entries.forEach(function (item) {
      if (!item.data.secret || item.openBody != null) return;
      const tags = item.data.tags && item.data.tags.length ? item.data.tags : ['locked'];
      const pw = tags.map(function (t) { return keys[t]; }).filter(Boolean)[0];
      if (pw) tryUnlock(item, pw).catch(function () {});
    });
  }

  /* ======================================================================
     WHERE IT WAS WRITTEN
     The state the spot is in, filled with satellite imagery and outlined,
     with a dot on the spot and the neighbouring states in grey fading out
     around it. Outlines come from us-atlas (states.js); imagery is Esri
     World Imagery tiles, which don't load until the entry scrolls into view.
     ====================================================================== */

  const SAT_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/';
  let states = null;
  let placeCount = 0;

  function mercX(lon) { return (lon + 180) / 360; }
  function mercY(lat) {
    const r = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
  }
  function westOfDateline(lon) { return lon > 0 ? lon - 360 : lon; }

  function loadStates() {
    if (states) return states;
    const topo = window.US_STATES;
    if (!topo) return (states = []);
    const sc = topo.transform.scale, tr = topo.transform.translate;
    const arcs = topo.arcs.map(function (arc) {
      let x = 0, y = 0;
      return arc.map(function (p) {
        x += p[0]; y += p[1];
        return [westOfDateline(x * sc[0] + tr[0]), y * sc[1] + tr[1]];
      });
    });
    function ring(ids) {
      const out = [];
      ids.forEach(function (i) {
        const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
        a.forEach(function (pt, k) { if (k || !out.length) out.push(pt); });
      });
      return out.map(function (pt) { return [mercX(pt[0]), mercY(pt[1]), pt[0], pt[1]]; });
    }
    states = topo.objects.states.geometries.map(function (g) {
      const polys = (g.type === 'Polygon' ? [g.arcs] : g.arcs).map(function (p) { return p.map(ring); });
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      polys.forEach(function (p) {
        p[0].forEach(function (pt) {
          box[0] = Math.min(box[0], pt[0]); box[1] = Math.min(box[1], pt[1]);
          box[2] = Math.max(box[2], pt[0]); box[3] = Math.max(box[3], pt[1]);
        });
      });
      return { name: g.properties.name, polys: polys, box: box };
    });
    return states;
  }

  function contains(state, lon, lat) {
    return state.polys.some(function (poly) {
      let inside = false;
      poly.forEach(function (r) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          if ((r[i][3] > lat) !== (r[j][3] > lat) &&
              lon < (r[j][2] - r[i][2]) * (lat - r[i][3]) / (r[j][3] - r[i][3]) + r[i][2]) inside = !inside;
        }
      });
      return inside;
    });
  }

  /* The page's own colours are muted greys and greens. This pushes one
     further towards its hue, kept light enough for dark text to sit on. */
  function toHSL(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return null;
    const n = parseInt(m[1], 16);
    const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }
  function hslCSS(h, s, l) {
    h = ((h % 1) + 1) % 1;
    return 'hsl(' + Math.round(h * 360) + ' ' + Math.round(clamp(s, 0, 1) * 100) + '% ' +
           Math.round(clamp(l, 0, 1) * 100) + '%)';
  }
  function vivid(hex, boost) {
    const c = toHSL(hex);
    if (!c) return hex;
    return hslCSS(c[0], Math.min(0.85, c[1] * (boost || 2.4)), clamp(c[2], 0.62, 0.84));
  }
  /* Three related colours from one: the colour itself pushed vivid, and a
     neighbour either side of it round the colour wheel. Greys get a little
     colour of their own first, so they don't stay flat. */
  function triad(hex) {
    const c = toHSL(hex) || [0.1, 0.1, 0.8];
    const s = clamp(c[1] * 2.4, 0.38, 0.8), l = clamp(c[2], 0.64, 0.82);
    return [hslCSS(c[0], s, l), hslCSS(c[0] + 0.09, s * 0.9, l + 0.05), hslCSS(c[0] - 0.12, s, l - 0.07)];
  }

  function toHex(c) {
    return '#' + c.map(function (v) { return Math.round(v).toString(16).padStart(2, '0'); }).join('');
  }

  /* Read the main colours of the ground at a place off one satellite tile:
     granite and pine for Yosemite, sand and sea for a beach. */
  function placePalette(place, done) {
    const z = 12, n = Math.pow(2, z);
    const x = Math.floor(mercX(westOfDateline(place.lon)) * n);
    const y = Math.floor(mercY(place.lat) * n);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () {
      const S = 32;
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, S, S);
      let px;
      try { px = ctx.getImageData(0, 0, S, S).data; } catch (err) { return; }
      const buckets = {};
      for (let i = 0; i < px.length; i += 4) {
        const key = (px[i] >> 5) + ',' + (px[i + 1] >> 5) + ',' + (px[i + 2] >> 5);
        const bk = buckets[key] || (buckets[key] = { n: 0, r: 0, g: 0, b: 0 });
        bk.n++; bk.r += px[i]; bk.g += px[i + 1]; bk.b += px[i + 2];
      }
      const picks = [];
      Object.keys(buckets).map(function (k) { return buckets[k]; })
        .sort(function (a, b) { return b.n - a.n; })
        .forEach(function (bk) {
          const col = [bk.r / bk.n, bk.g / bk.n, bk.b / bk.n];
          if (picks.length < 3 && picks.every(function (p) {
            return Math.hypot(p[0] - col[0], p[1] - col[1], p[2] - col[2]) > 38;
          })) picks.push(col);
        });
      if (picks.length) done(picks.map(function (c) { return vivid(toHex(c), 2.8); }));
    };
    img.src = SAT_URL + z + '/' + y + '/' + x;
  }

  /* Every entry gets its own soft wash of three colours, laid out a little
     differently each time. An entry with a place takes its colours from the
     ground there instead, once the satellite tile has been read. */
  function washOf(cols, seed) {
    const r = rng(seed);
    return cols.map(function (c, i) {
      const x = (i === 0 ? 10 : i === 1 ? 60 : 30) + r() * 30;
      const y = (i === 0 ? 10 : i === 1 ? 35 : 65) + r() * 25;
      const w = 45 + r() * 25, h = 35 + r() * 20;
      return 'radial-gradient(ellipse ' + w.toFixed(0) + '% ' + h.toFixed(0) + '% at ' +
             x.toFixed(0) + '% ' + y.toFixed(0) + '%,' + c + ',transparent 70%)';
    }).join(',');
  }
  function paintWash(item, cols) {
    item.palette = cols;
    item.el.style.setProperty('--wash', washOf(cols, 101 + item.slug.length * 7919 + (item.data.date || '').length));
    item.el.classList.add('has-wash');
  }
  function washAll() {
    entries.forEach(function (item) {
      paintWash(item, triad(item.data.bg || HERO_BG));
      const place = item.data.place;
      if (!place || typeof place.lat !== 'number' || typeof place.lon !== 'number') return;
      placePalette(place, function (cols) {
        paintWash(item, [cols[0], cols[1] || cols[0], cols[2] || cols[1] || cols[0]]);
        item.washBg = cols[0];
        paintBackdrop();
        buildTicks();
        if (item === visible[activeIdx]) tintBlobs(item);
      });
    });
    if (activeIdx >= 0) tintBlobs(visible[activeIdx]);
  }

  /* Under the dials, the map of each entry that has a place. They're all
     stacked in one slot. Moving from one entry to the next, the old map
     fades out and drifts away before the new one fades in, so two maps
     never show over each other. */
  let cards = [];
  function buildCards() {
    if (!railMap) return;
    cards = [];
    railMap.innerHTML = '';
    visible.forEach(function (item, i) {
      const place = item.data.place;
      if (!place || typeof place.lat !== 'number' || typeof place.lon !== 'number') return;
      const el = document.createElement('div');
      el.className = 'rail-card';
      el.innerHTML = placeHTML(place);
      railMap.appendChild(el);
      cards.push({ el: el, at: i });
    });
  }
  function layoutCards(p) {
    cards.forEach(function (c) {
      const d = c.at - p;
      const op = clamp(1 - Math.abs(d) * 2, 0, 1);
      const y = clamp(d, -1, 1) * 36;
      const look = op.toFixed(3) + '|' + y.toFixed(1);
      if (c.el._look === look) return;
      c.el._look = look;
      c.el.style.opacity = op.toFixed(3);
      c.el.style.visibility = op > 0 ? '' : 'hidden';
      c.el.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
    });
  }

  function placeHTML(place) {
    if (!place || typeof place.lat !== 'number' || typeof place.lon !== 'number') return '';
    const W = 300, H = 220, T = 256;
    const lon = westOfDateline(place.lon);
    const all = loadStates();
    const home = all.filter(function (s) {
      return place.state ? s.name === place.state : contains(s, lon, place.lat);
    })[0];

    const px = mercX(lon), py = mercY(place.lat);
    const box = home ? home.box : [px - 0.008, py - 0.008, px + 0.008, py + 0.008];
    const s = Math.min(W * 0.74 / (box[2] - box[0]), H * 0.74 / (box[3] - box[1]));
    const ox = (box[0] + box[2]) / 2 * s - W / 2;
    const oy = (box[1] + box[3]) / 2 * s - H / 2;
    const view = [ox / s, oy / s, (ox + W) / s, (oy + H) / s];

    function pathOf(state) {
      return state.polys.map(function (poly) {
        return poly.map(function (r) {
          let d = '', lx = NaN, ly = NaN;
          r.forEach(function (pt, k) {
            const x = pt[0] * s - ox, y = pt[1] * s - oy;
            if (k && Math.abs(x - lx) < 0.6 && Math.abs(y - ly) < 0.6) return;
            d += (d ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
            lx = x; ly = y;
          });
          return d + 'Z';
        }).join('');
      }).join('');
    }

    const near = all.filter(function (st) {
      return st !== home && st.box[2] > view[0] && st.box[0] < view[2] &&
             st.box[3] > view[1] && st.box[1] < view[3];
    }).map(pathOf).join('');

    const id = 'place-' + (++placeCount);
    let sat = '';
    if (home) {
      const homePath = pathOf(home);
      const z = clamp(Math.ceil(Math.log2(s / T)), 1, 13);
      const n = Math.pow(2, z), ts = s / n;
      let tiles = '';
      for (let r = Math.floor(box[1] * n); r < box[3] * n; r++) {
        if (r < 0 || r >= n) continue;
        for (let c = Math.floor(box[0] * n); c < box[2] * n; c++) {
          tiles += '<img class="place-tile" alt="" loading="lazy" decoding="async" ' +
                   'src="' + SAT_URL + z + '/' + r + '/' + (((c % n) + n) % n) + '" ' +
                   'style="left:' + (c * ts - ox).toFixed(1) + 'px;top:' + (r * ts - oy).toFixed(1) + 'px;' +
                   'width:' + Math.ceil(ts + 1) + 'px;height:' + Math.ceil(ts + 1) + 'px">';
        }
      }
      sat = '<div class="place-sat" style="clip-path:path(\'' + homePath + '\')">' + tiles + '</div>' +
            '<svg class="place-lines" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' +
              '<path class="place-home" d="' + homePath + '"/>' +
            '</svg>';
    }

    return '<figure class="place">' +
             '<div class="place-map" style="width:' + W + 'px;height:' + H + 'px">' +
               '<svg class="place-lines" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' +
                 '<defs>' +
                   '<radialGradient id="' + id + '-fade" cx=".5" cy=".5" r=".5">' +
                     '<stop offset=".35" stop-color="#fff"/><stop offset="1" stop-color="#000"/>' +
                   '</radialGradient>' +
                   '<mask id="' + id + '-mask"><rect width="' + W + '" height="' + H + '" fill="url(#' + id + '-fade)"/></mask>' +
                 '</defs>' +
                 '<path class="place-near" mask="url(#' + id + '-mask)" d="' + near + '"/>' +
               '</svg>' +
               sat +
               '<span class="place-pin" aria-hidden="true" style="left:' + (px * s - ox).toFixed(1) + 'px;top:' + (py * s - oy).toFixed(1) + 'px"></span>' +
             '</div>' +
             '<figcaption>' +
               '<span class="place-name">' + esc(place.name || '') + '</span>' +
               '<a class="place-credit" href="https://www.esri.com/en-us/legal/copyright-trademarks" ' +
                  'target="_blank" rel="noopener noreferrer">Imagery &copy; Esri</a>' +
             '</figcaption>' +
           '</figure>';
  }

  /* Swap a track's card for the real SoundCloud player, started straight
     away if it was clicked. The page height changes, so the timeline has to
     be re-measured after. */
  function playTrack(card, autoplay) {
    const id = card.dataset.sc;
    const src = 'https://w.soundcloud.com/player/?url=' +
                encodeURIComponent('https://api.soundcloud.com/tracks/' + id) +
                '&color=%232a2c28&auto_play=' + (autoplay ? 'true' : 'false') + '&hide_related=true' +
                '&show_comments=false&show_user=false&show_reposts=false&show_teaser=false';
    const frame = document.createElement('iframe');
    frame.className = 'music-embed sc-embed';
    frame.title = (card.dataset.title || 'Track') + ' \u2014 SoundCloud player';
    frame.setAttribute('allow', 'autoplay');
    frame.src = src;
    frame.addEventListener('load', relayout, { once: true });
    card.replaceWith(frame);
    relayout();
  }

  /* Build each player shortly before its entry scrolls into view, so the
     real SoundCloud players are already there when you reach them without
     loading all of them up front. */
  function observeTracks() {
    const cards = feed.querySelectorAll('.music-card[data-sc]');
    if (!('IntersectionObserver' in window)) {
      cards.forEach(function (c) { playTrack(c, false); });
      return;
    }
    const io = new IntersectionObserver(function (rows) {
      rows.forEach(function (row) {
        if (!row.isIntersecting) return;
        io.unobserve(row.target);
        if (row.target.isConnected) playTrack(row.target, false);
      });
    }, { rootMargin: '800px 0px' });
    cards.forEach(function (c) { io.observe(c); });
  }

  function renderFeed() {
    const frag = document.createDocumentFragment();
    entries.forEach(function (item) { frag.appendChild(renderEntry(item)); });
    feed.appendChild(frag);
  }

  /* ======================================================================
     THE DIALS
     ====================================================================== */

  /* per-entry index into each reel */
  let yearOf = [], monthOf = [];
  let geom = { cell: 38, dial: 342 };

  function buildDials() {
    const years = [], months = [];
    yearOf = []; monthOf = [];

    visible.forEach(function (item, i) {
      const d = parseDate(item.data.date);

      let yi = -1;
      for (let k = 0; k < years.length; k++) if (years[k].y === d.y) { yi = k; break; }
      if (yi === -1) { years.push({ y: d.y, idx: i }); yi = years.length - 1; }

      let mi = -1;
      for (let k = 0; k < months.length; k++) if (months[k].y === d.y && months[k].m === d.m) { mi = k; break; }
      if (mi === -1) { months.push({ y: d.y, m: d.m, idx: i }); mi = months.length - 1; }

      yearOf.push(yi);
      monthOf.push(mi);
    });

    fillReel(reels.year,  years.map(r => ({ label: r.bad ? '----' : String(r.y), idx: r.idx })));
    fillReel(reels.month, months.map(r => ({ label: (MONTHS[r.m - 1] || '---').toUpperCase(), idx: r.idx })));
    fillReel(reels.day,   visible.map(function (item, i) {
      const d = parseDate(item.data.date);
      return { label: d.bad ? '--' : String(d.d).padStart(2, '0'), idx: i };
    }));

    measureDials();
  }

  function fillReel(reel, cells) {
    if (!reel) return;
    reel.innerHTML = cells.map(function (c) {
      return '<li class="cell"><button type="button" data-idx="' + c.idx + '">' + esc(c.label) + '</button></li>';
    }).join('');
  }

  function measureDials() {
    const dial = $('.dial');
    const cell = reels.day && reels.day.firstElementChild;
    if (dial && dial.clientHeight) geom.dial = dial.clientHeight;
    if (cell && cell.offsetHeight) geom.cell = cell.offsetHeight;
  }

  function placeReel(reel, pos) {
    if (!reel) return;
    const y = geom.dial / 2 - geom.cell / 2 - pos * geom.cell;
    reel.style.transform = 'translate3d(0,' + y.toFixed(2) + 'px,0)';

    const read = Math.round(pos);
    const cells = reel.children;
    for (let k = 0; k < cells.length; k++) {
      const dist = Math.abs(k - pos);
      const btn = cells[k].firstElementChild;
      if (btn) {
        const op = (clamp(1 - dist * 0.45, 0, 1) * 0.92 + 0.06).toFixed(3);
        const sc = clamp(1.2 - dist * 0.2, 0.72, 1.2).toFixed(3);
        if (btn._look !== op + sc) {
          btn._look = op + sc;
          btn.style.opacity = op;
          btn.style.transform = 'scale(' + sc + ')';
        }
      }
      const isRead = k === read;
      if (cells[k].classList.contains('is-read') !== isRead) {
        cells[k].classList.toggle('is-read', isRead);
      }
    }
  }

  /* p is a fractional entry index: 2.5 means "halfway between entry 2 and 3" */
  function layoutDials(p) {
    if (!visible.length) return;
    const i0 = clamp(Math.floor(p), 0, visible.length - 1);
    const i1 = clamp(i0 + 1, 0, visible.length - 1);
    const f  = p - i0;

    placeReel(reels.year,  yearOf[i0]  + (yearOf[i1]  - yearOf[i0])  * f);
    placeReel(reels.month, monthOf[i0] + (monthOf[i1] - monthOf[i0]) * f);
    placeReel(reels.day,   p);
    layoutCards(p);
  }

  /* the reels carry a little weight instead of snapping to the scrollbar */
  let targetP = 0, shownP = 0, dialRaf = null;

  function spinDials() {
    const diff = targetP - shownP;
    if (Math.abs(diff) < 0.0008) {
      shownP = targetP;
      layoutDials(shownP);
      dialRaf = null;
      return;
    }
    shownP += diff * 0.17;
    layoutDials(shownP);
    dialRaf = requestAnimationFrame(spinDials);
  }

  function setDials(p) {
    targetP = p;
    /* A hidden tab never runs rAF, so settle instantly rather than leaving
       the reels unpositioned until the tab is looked at again. */
    if (reduceMotion || document.hidden) { shownP = p; layoutDials(p); return; }
    if (!dialRaf) dialRaf = requestAnimationFrame(spinDials);
  }

  /* ======================================================================
     where are we? — the reference line the dials read from
     ====================================================================== */

  let anchors = [];

  /* The viewport line an entry has to sit on to count as "current".
     On desktop that's literally where the dial window is once the rail has
     stuck to the top — measured as an offset inside the rail, because before
     you've scrolled past the hero the rail itself is still way down the page. */
  function refLine() {
    const rail = $('.rail');
    const win  = $('.dial-window');
    if (rail && win && !window.matchMedia('(max-width: 720px)').matches) {
      const wr = win.getBoundingClientRect();
      const rr = rail.getBoundingClientRect();
      if (wr.height) return (wr.top - rr.top) + wr.height / 2;
    }
    return window.innerHeight * 0.4;
  }

  /* scrollY at which each entry's top edge reaches the reference line */
  function measure() {
    const line = refLine();
    anchors = visible.map(function (item) {
      const r = item.el.getBoundingClientRect();
      return r.top + window.scrollY - line;
    });
    measureDials();
    buildTicks();
  }

  /* How far through the archive we are, as a fractional entry index. It
     holds still on a whole number while you read an entry, however long it
     is, and only moves on in a short stretch either side of where one entry
     meets the next. */
  const BLEND = 360;
  function progressAt(sy) {
    let p = 0;
    for (let i = 1; i < anchors.length; i++) {
      const w = Math.max(1, Math.min(BLEND, 0.6 * (anchors[i] - anchors[i - 1]), 0.6 * ((anchors[i + 1] || Infinity) - anchors[i])));
      const t = clamp((sy - (anchors[i] - w / 2)) / w, 0, 1);
      p += t * t * (3 - 2 * t);
    }
    return p;
  }

  function setActive(idx) {
    if (idx === activeIdx && !activeStale) return;
    activeIdx = idx;
    activeStale = false;

    if (readout) {
      if (idx >= 0) {
        const e = visible[idx].data;
        readout.textContent = e.title || e.by || (KINDS[e.type] || {}).label || '';
      } else {
        readout.textContent = '';
      }
    }

    paintTicks();
    if (idx >= 0) tintBlobs(visible[idx]);

    if (idx >= 0) {
      if (hashLocked()) return;
      const slug = visible[idx].slug;
      if (location.hash.replace(/^#/, '') !== slug) {
        history.replaceState(null, '', '#' + slug);
      }
    } else if (location.hash && !hashLocked()) {
      // up in the hero: keep the address bar clean
      history.replaceState(null, '', location.pathname + location.search);
    }
  }

  /* ======================================================================
     THE SCRUBBER
     A tick per entry on a tall thin track, plus a handle you can drag to
     fly through the whole archive.

     The track reads as a time axis running from the past to the present:
     bottom to top while it's upright beside the dials, left to right once
     it lies flat on a phone. The coloured part of the line is the stretch of
     archive older than wherever you're reading, so it shrinks back towards
     the past end as you scroll down into older entries.
     ====================================================================== */

  const scrub = {
    root:   $('#scrub'),
    track:  $('#scrubTrack'),
    fill:   $('#scrubFill'),
    ticks:  $('#scrubTicks'),
    handle: $('#scrubHandle'),
    dragging: false,
  };

  const maxScroll = () => Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const isHorizontal = () => window.matchMedia('(max-width: 720px)').matches;

  /* Where a point on the page falls along the time axis, 0 at the oldest
     entry and 100 at the newest. The newest entry is at the top of the
     document, so this is simply scroll progress read backwards. */
  function onAxis(scrollY) {
    return 100 - clamp((scrollY / maxScroll()) * 100, 0, 100);
  }

  /* One dot per entry, sitting alongside the track so you can see how many
     pieces there are and how they're spaced out in time. */
  function buildTicks() {
    if (!scrub.ticks) return;
    const flat = isHorizontal();
    scrub.ticks.innerHTML = visible.map(function (item, i) {
      const r  = item.el.getBoundingClientRect();
      const at = onAxis(r.top + window.scrollY);
      const d  = parseDate(item.data.date);
      const title = (item.data.title || (KINDS[item.data.type] || {}).label || 'Entry') +
                    (d.bad ? '' : ' \u2014 ' + MONTHS[d.m - 1] + ' ' + d.d + ', ' + d.y);
      /* CSS offsets are measured from the top and the left, which are
         opposite ends of the axis: the past is at the bottom of the upright
         track but at the left of the flat one. */
      const pos = flat
        ? 'left:' + at.toFixed(2) + '%'
        : 'top:'  + (100 - at).toFixed(2) + '%';
      return '<i style="' + pos + '" data-i="' + i + '" title="' + esc(title) + '"></i>';
    }).join('');
    /* Past a certain number the dots start touching each other and read as
       a dotted line rather than as separate pieces, so they shrink. */
    scrub.ticks.classList.toggle('is-dense', visible.length > 24);
    paintTrack(flat);
    paintTicks();
  }

  /* Paint the track itself in bands, each post's colour over its own
     stretch of the timeline, so the line reads as the archive's colours. */
  function paintTrack(flat) {
    if (!scrub.track) return;
    const marks = visible.map(function (item) {
      const r = item.el.getBoundingClientRect();
      const at = onAxis(r.top + window.scrollY);
      return { pos: flat ? at : 100 - at, col: item.washBg || vivid(item.data.bg || HERO_BG) };
    }).sort(function (a, b) { return a.pos - b.pos; });
    if (!marks.length) { scrub.track.style.backgroundImage = ''; return; }
    const stops = [];
    marks.forEach(function (m, i) {
      const from = i ? (marks[i - 1].pos + m.pos) / 2 : 0;
      const to = i < marks.length - 1 ? (m.pos + marks[i + 1].pos) / 2 : 100;
      stops.push(m.col + ' ' + from.toFixed(2) + '%', m.col + ' ' + to.toFixed(2) + '%');
    });
    scrub.track.style.backgroundImage =
      'linear-gradient(to ' + (flat ? 'right' : 'bottom') + ',' + stops.join(',') + ')';
  }

  /* Light up the dot for whichever entry we're reading. */
  function paintTicks() {
    if (!scrub.ticks) return;
    const dots = scrub.ticks.children;
    for (let i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('is-here', i === activeIdx);
    }
  }

  /* reflect the current scroll position in the handle */
  function paintScrub() {
    if (!scrub.handle) return;
    const at = onAxis(window.scrollY);
    if (isHorizontal()) {
      scrub.handle.style.left = at.toFixed(2) + '%';
      scrub.handle.style.top = '';
      if (scrub.fill) { scrub.fill.style.width = at.toFixed(2) + '%'; scrub.fill.style.height = ''; }
    } else {
      scrub.handle.style.top = (100 - at).toFixed(2) + '%';
      scrub.handle.style.left = '';
      if (scrub.fill) { scrub.fill.style.height = at.toFixed(2) + '%'; scrub.fill.style.width = ''; }
    }
    scrub.handle.setAttribute('aria-valuenow', Math.round(at));

    if (scrub.ticks) {
      const p = progressAt(window.scrollY);
      const dots = scrub.ticks.children;
      for (let i = 0; i < dots.length; i++) {
        const near = Math.max(0, 1 - Math.abs(i - p) / 2.2);
        const v = (near * near * (3 - 2 * near)).toFixed(3);
        if (dots[i]._near !== v) {
          dots[i]._near = v;
          dots[i].style.setProperty('--near', v);
        }
      }
    }

    /* Label the handle with whatever entry sits at this point on the axis
       rather than with the active one, which is blank up in the hero and
       would leave a stale date sitting under the thumb. */
    if (visible.length) {
      const near = clamp(Math.round(progressAt(window.scrollY)), 0, visible.length - 1);
      const d = parseDate(visible[near].data.date);
      const label = d.bad ? '' : MONTHS[d.m - 1] + ' ' + d.d + ', ' + d.y;
      scrub.handle.dataset.label = label;
      scrub.handle.setAttribute('aria-valuetext', label);
    }
  }

  /* pointer position -> scroll position.
     'instant' matters here: 'auto' would inherit the page's smooth scrolling
     and the handle would swim away from the pointer instead of tracking it. */
  function scrubTo(ev) {
    const r = scrub.track.getBoundingClientRect();
    /* flat: dragging right moves towards the present, which is the top of
       the document, so the scroll fraction runs the other way */
    const frac = isHorizontal()
      ? 1 - (ev.clientX - r.left) / (r.width || 1)
      : (ev.clientY - r.top) / (r.height || 1);
    window.scrollTo({ top: clamp(frac, 0, 1) * maxScroll(), behavior: 'instant' });
  }

  function bindScrub() {
    if (!scrub.track) return;

    scrub.track.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      /* scrub.dragging also holds the address bar steady — see hashLocked() */
      scrub.dragging = true;
      scrub.root.classList.add('is-dragging');
      scrub.handle.focus();
      scrub.track.setPointerCapture(ev.pointerId);
      scrubTo(ev);
    });

    scrub.track.addEventListener('pointermove', function (ev) {
      if (scrub.dragging) scrubTo(ev);
    });

    function endDrag(ev) {
      if (!scrub.dragging) return;
      scrub.dragging = false;
      scrub.root.classList.remove('is-dragging');
      if (ev && ev.pointerId != null && scrub.track.hasPointerCapture(ev.pointerId)) {
        scrub.track.releasePointerCapture(ev.pointerId);
      }
      /* The address bar was frozen for the whole drag, so whatever it says
         is about where we grabbed the handle, not where we let go. */
      activeStale = true;
      update();
    }
    scrub.track.addEventListener('pointerup', endDrag);
    scrub.track.addEventListener('pointercancel', endDrag);
    scrub.track.addEventListener('lostpointercapture', endDrag);

    /* Keyboard, read against the axis rather than the page: up and right go
       towards the present, down and left towards the past, and Home/End sit
       at the oldest and newest ends. Because the feed is newest first, going
       newer means stepping backwards through it. */
    scrub.handle.addEventListener('keydown', function (ev) {
      const newer = ev.key === 'ArrowUp'   || ev.key === 'ArrowRight';
      const older = ev.key === 'ArrowDown' || ev.key === 'ArrowLeft';
      if (!newer && !older && ev.key !== 'Home' && ev.key !== 'End') return;
      ev.preventDefault();
      if (!visible.length) return;

      const oldest = visible.length - 1;
      const idx = ev.key === 'Home' ? oldest
                : ev.key === 'End'  ? 0
                : clamp((activeIdx < 0 ? 0 : activeIdx) + (newer ? -1 : 1), 0, oldest);
      jumpTo(visible[idx].slug, true);
    });
  }

  /* ======================================================================
     the gradient backdrop
     ====================================================================== */

  function paintBackdrop() {
    /* Collapse the layer before measuring. It's absolutely positioned, so its
       own height counts towards scrollHeight, and measuring around it would
       let the page only ever grow: filter the feed down to two entries, or
       turn a phone on its side, and the old height would survive as dead
       space at the bottom with the timeline stranded above it. */
    backdrop.style.height = '0px';
    const docH = Math.max(
      document.documentElement.scrollHeight,
      document.body.scrollHeight
    );
    backdrop.style.height = docH + 'px';

    if (!visible.length) {
      backdrop.style.backgroundImage = 'linear-gradient(to bottom,' + HERO_BG + ',' + HERO_BG + ')';
      return;
    }

    const stops = [HERO_BG + ' 0%'];
    let lastColor = HERO_BG;

    visible.forEach(function (item) {
      const r = item.el.getBoundingClientRect();
      const center = r.top + window.scrollY + r.height / 2;
      const pct = clamp((center / docH) * 100, 0, 100);
      lastColor = item.washBg || vivid(item.data.bg || HERO_BG);
      stops.push(lastColor + ' ' + pct.toFixed(2) + '%');
    });

    stops.push(lastColor + ' 100%');
    backdrop.style.backgroundImage = 'linear-gradient(to bottom,' + stops.join(',') + ')';
  }

  function makeBlobs() {
    const host = $('#blobs');
    if (!host || reduceMotion) return;
    const r = rng(1337);
    const tints = ['#fdfcfa', '#c6d0bb', '#e0c7a6', '#bfc9cf', '#d6d2c6'];
    let html = '';
    for (let i = 0; i < 5; i++) {
      const size = 42 + r() * 36;
      html += '<span style="' +
        'width:' + size.toFixed(1) + 'vw;height:' + size.toFixed(1) + 'vw;' +
        'left:' + (r() * 92).toFixed(1) + 'vw;top:' + (r() * 88).toFixed(1) + 'vh;' +
        'background-color:' + tints[i % tints.length] + ';' +
        'animation-duration:' + (18 + r() * 22).toFixed(1) + 's;' +
        'animation-delay:-' + (r() * 16).toFixed(1) + 's;' +
      '"></span>';
    }
    host.innerHTML = html;
  }

  /* The drifting haze takes on the colours of whatever you're reading. */
  function tintBlobs(item) {
    const host = $('#blobs');
    if (!host || !item || !item.palette) return;
    const spans = host.children;
    for (let i = 0; i < spans.length; i++) {
      spans[i].style.backgroundColor = item.palette[i % item.palette.length];
    }
  }

  /* ======================================================================
     scroll handling
     ====================================================================== */

  let ticking = false;

  /* The pill bar floats over the text, so tuck it away while the reader is
     moving forward and bring it back the moment they scroll up. */
  let lastY = 0, tucked = false;

  function updateFilterBar() {
    const bar = $('#filters');
    if (!bar) return;
    const y = window.scrollY;
    const dy = y - lastY;
    if (Math.abs(dy) < 8) return;
    lastY = y;
    const hide = dy > 0 && y > 320;
    if (hide !== tucked) {
      tucked = hide;
      bar.classList.toggle('is-tucked', hide);
    }
  }

  function update() {
    updateFilterBar();
    if (!visible.length) { setActive(-1); return; }

    const p = progressAt(window.scrollY);
    setDials(p);

    /* nothing is active while we're still up in the hero */
    const firstTop = visible[0].el.getBoundingClientRect().top;
    const past = firstTop <= refLine();
    setActive(past ? clamp(Math.round(p), 0, visible.length - 1) : -1);

    paintScrub();
  }

  /* scrolling is noisy, so coalesce it to one update per frame */
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () { ticking = false; update(); });
  }

  function relayout() {
    measure();
    paintBackdrop();
    update();
  }

  function observeReveal() {
    if (reduceMotion || !('IntersectionObserver' in window)) {
      entries.forEach(function (i) { i.el.classList.add('in'); });
      return;
    }
    const io = new IntersectionObserver(function (rows) {
      rows.forEach(function (row) {
        if (row.isIntersecting) { row.target.classList.add('in'); io.unobserve(row.target); }
      });
    /* Threshold has to stay at zero. It's a fraction of the entry's own
       area, and a long trip report is many screens tall, so asking for even
       a few percent of one to be on screen at once is impossible and the
       entry would never un-hide itself. */
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0 });
    entries.forEach(function (i) { io.observe(i.el); });
  }

  /* ======================================================================
     deep links
     ====================================================================== */

  function jumpTo(slug, smooth) {
    let item = null;
    for (let i = 0; i < entries.length; i++) if (entries[i].slug === slug) { item = entries[i]; break; }
    if (!item) return false;

    // if a filter is hiding it, drop back to "everything" so the link works
    if (item.el.style.display === 'none') setFilter('all');

    history.replaceState(null, '', '#' + slug);
    hashLockUntil = Date.now() + (smooth && !reduceMotion ? 1400 : 250);

    if (!smooth || reduceMotion) {
      const prev = document.documentElement.style.scrollBehavior;
      document.documentElement.style.scrollBehavior = 'auto';
      item.el.scrollIntoView({ block: 'start' });
      document.documentElement.style.scrollBehavior = prev;
    } else {
      item.el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    return true;
  }

  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  function copyLink(slug) {
    const url = location.origin + location.pathname + '#' + slug;

    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      document.body.removeChild(ta);
      toast(ok ? 'Link copied' : url);
    }

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(function () { toast('Link copied'); }, fallback);
    } else {
      fallback();
    }
    history.replaceState(null, '', '#' + slug);
  }

  /* ======================================================================
     lightbox
     ====================================================================== */

  const lb = {
    root: $('#lightbox'), img: $('#lbImg'), cap: $('#lbCap'),
    list: [], i: 0, lastFocus: null,
  };

  function lbOpen(figures, index) {
    lb.list = figures.map(function (f) {
      return { src: f.dataset.full, cap: f.dataset.cap, alt: (f.querySelector('img') || {}).alt || '' };
    });
    lb.i = index;
    lb.lastFocus = document.activeElement;
    lb.root.hidden = false;
    document.body.style.overflow = 'hidden';
    lbShow();
    $('#lbClose').focus();
  }

  function lbShow() {
    const cur = lb.list[lb.i];
    if (!cur) return;
    lb.img.src = cur.src;
    lb.img.alt = cur.alt;
    lb.cap.textContent = cur.cap || '';
    const many = lb.list.length > 1;
    $('#lbPrev').style.visibility = many ? 'visible' : 'hidden';
    $('#lbNext').style.visibility = many ? 'visible' : 'hidden';
  }

  function lbClose() {
    lb.root.hidden = true;
    lb.img.src = '';
    document.body.style.overflow = '';
    if (lb.lastFocus && lb.lastFocus.focus) lb.lastFocus.focus();
  }

  function lbStep(n) {
    if (!lb.list.length) return;
    lb.i = (lb.i + n + lb.list.length) % lb.list.length;
    lbShow();
  }

  /* ======================================================================
     filters
     ====================================================================== */

  function buildFilters() {
    const host = $('#filters');
    if (!host) return;

    const present = [];
    entries.forEach(function (i) {
      const t = i.data.type;
      if (KINDS[t] && present.indexOf(t) === -1) present.push(t);
    });

    let html = '<button data-filter="all" aria-pressed="true">Everything</button>';
    present.forEach(function (t) {
      html += '<button data-filter="' + t + '" aria-pressed="false">' + esc(KINDS[t].label) + '</button>';
    });
    host.innerHTML = html;

    host.addEventListener('click', function (ev) {
      const btn = ev.target.closest('button[data-filter]');
      if (btn) setFilter(btn.dataset.filter);
    });
  }

  function setFilter(type) {
    if (filter === type) return;
    filter = type;

    $$('#filters button[data-filter]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.filter === type));
    });

    entries.forEach(function (item) {
      const show = type === 'all' || item.data.type === type;
      item.el.style.display = show ? '' : 'none';
      if (show) item.el.classList.add('in');
    });

    visible = entries.filter(function (i) { return i.el.style.display !== 'none'; });
    /* indices mean something different now, and the entry the address bar
       names may not even be on the page any more */
    activeIdx = -1;
    activeStale = true;
    shownP = 0; targetP = 0;
    buildDials();
    buildCards();
    layoutDials(0);
    relayout();
  }

  /* ======================================================================
     wire everything up
     ====================================================================== */

  function bind() {
    bindScrub();

    /* dial clicks: jump to the entry that cell represents */
    $('#dials').addEventListener('click', function (ev) {
      const btn = ev.target.closest('button[data-idx]');
      if (!btn) return;
      const item = visible[+btn.dataset.idx];
      if (item) jumpTo(item.slug, true);
    });

    /* copy-link buttons and photo clicks */
    feed.addEventListener('click', function (ev) {
      const link = ev.target.closest('.e-link');
      if (link) { copyLink(link.dataset.slug); return; }

      const card = ev.target.closest('.music-card[data-sc]');
      if (card) { playTrack(card, true); return; }

      if (ev.target.closest('.lock')) return;   // the form handles itself

      const fig = ev.target.closest('figure.shot');
      if (fig) {
        const figs = $$('figure.shot', fig.closest('.gallery'));
        lbOpen(figs, figs.indexOf(fig));
      }
    });

    /* lightbox */
    $('#lbClose').addEventListener('click', lbClose);
    $('#lbPrev').addEventListener('click', function () { lbStep(-1); });
    $('#lbNext').addEventListener('click', function () { lbStep(1); });
    lb.root.addEventListener('click', function (ev) {
      if (ev.target === lb.root || ev.target.classList.contains('lb-figure')) lbClose();
    });
    document.addEventListener('keydown', function (ev) {
      if (lb.root.hidden) return;
      if (ev.key === 'Escape')     { lbClose(); }
      if (ev.key === 'ArrowLeft')  { lbStep(-1); }
      if (ev.key === 'ArrowRight') { lbStep(1); }
    });

    /* unlocking a locked entry */
    feed.addEventListener('submit', function (ev) {
      const form = ev.target.closest('.lock');
      if (!form) return;
      ev.preventDefault();

      let item = null;
      for (let i = 0; i < entries.length; i++) {
        if (entries[i].slug === form.dataset.slug) { item = entries[i]; break; }
      }
      if (!item) return;

      const field = $('.lock-input', form);
      const oops  = $('.lock-error', form);
      const go    = $('.lock-go', form);
      oops.textContent = '';
      go.disabled = true;
      go.textContent = 'Unlocking\u2026';

      tryUnlock(item, field.value).catch(function () {
        /* The form is still the one on screen, since nothing was replaced. */
        go.disabled = false;
        go.textContent = 'Unlock';
        oops.textContent = 'That password doesn\u2019t open this one.';
        field.select();
      });
    });

    /* scroll + resize */
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', relayout);
    window.addEventListener('orientationchange', relayout);

    /* Late-loading images change the page height, so re-measure. Photos
       written into the prose don't get a fixed shape in the stylesheet —
       they keep whatever shape they were shot in — so until each one
       arrives it sits in a placeholder box, and 'is-loaded' releases it. */
    window.addEventListener('load', relayout);
    $$('img', feed).forEach(function (img) {
      const settle = function () { img.classList.add('is-loaded'); relayout(); };
      if (img.complete && img.naturalWidth) settle();
      else img.addEventListener('load', settle, { once: true });
    });

    /* someone edits the hash, or follows an in-page link */
    window.addEventListener('hashchange', function () {
      const h = location.hash.replace(/^#/, '');
      if (h && h !== 'top' && h !== 'feed') jumpTo(h, true);
    });

    /* fonts arriving can reflow text */
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(relayout);
    }
  }

  function init() {
    if (!feed) return;

    prepare();
    renderFeed();
    visible = entries.slice();

    buildDials();
    buildCards();
    layoutDials(0);
    buildFilters();
    makeBlobs();
    observeReveal();
    bind();
    reopenRemembered();
    relayout();
    observeTracks();
    washAll();

    /* honour a #slug the visitor arrived with */
    requestAnimationFrame(function () {
      if (wantedHash && wantedHash !== 'top' && wantedHash !== 'feed') {
        jumpTo(wantedHash, false);
      }
      relayout();
    });

    /* one more pass once fonts and images have settled */
    setTimeout(relayout, 600);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
