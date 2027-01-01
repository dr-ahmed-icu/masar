/* مسار — places (POI) layer from OpenStreetMap via Overpass */
'use strict';

const POI = {
  on: false,
  busy: false,
  items: [],
  markers: null,
  lastKey: '',
  enabled: {},
  timer: null,
  counts: {},

  cats: [
    { id: 'restaurant', label: 'مطاعم', color: '#e8590c', q: '["amenity"="restaurant"]', glyph: 'fork' },
    { id: 'fast_food', label: 'وجبات سريعة', color: '#e8a33d', q: '["amenity"="fast_food"]', glyph: 'burger' },
    { id: 'cafe', label: 'كافيهات', color: '#b0763a', q: '["amenity"="cafe"]', glyph: 'cup' },
    { id: 'pharmacy', label: 'صيدليات', color: '#2f9e44', q: '["amenity"="pharmacy"]', glyph: 'cross' },
    { id: 'hospital', label: 'مستشفيات', color: '#e03131', q: '["amenity"~"^(hospital|clinic)$"]', glyph: 'hosp' },
    { id: 'fuel', label: 'بنزين', color: '#1c7ed6', q: '["amenity"="fuel"]', glyph: 'pump' },
    { id: 'worship', label: 'مساجد', color: '#7048e8', q: '["amenity"="place_of_worship"]', glyph: 'dome' },
    { id: 'atm', label: 'ATM وبنوك', color: '#0c8599', q: '["amenity"~"^(atm|bank)$"]', glyph: 'card' },
    { id: 'supermarket', label: 'سوبر ماركت', color: '#c2255c', q: '["shop"="supermarket"]', glyph: 'cart' },
    { id: 'parking', label: 'مواقف', color: '#495057', q: '["amenity"="parking"]', glyph: 'park' },
    { id: 'rail', label: 'محطات قطار', color: '#e8b23a', q: '["railway"~"^(station|halt|subway_entrance)$"]', glyph: 'train' },
  ],

  init() {
    const saved = store.get('poiOn', null);
    this.cats.forEach((c) => {
      this.enabled[c.id] = saved ? !!saved[c.id] : true;
    });
    this.markers = L.layerGroup();
    this.renderChips();
    if (store.get('poiLayer', false)) this.turnOn(true);
  },

  renderChips() {
    const box = $('#poiChips');
    if (!box) return;
    box.innerHTML = this.cats
      .map((c) => {
        const n = this.counts[c.id];
        const on = this.enabled[c.id];
        return (
          '<button class="poiChip' + (on ? ' on' : '') + '" data-cat="' + c.id + '" style="--c:' + c.color + '">' +
          '<i></i>' + esc(c.label) + (n != null ? ' <b>' + n + '</b>' : '') +
          '</button>'
        );
      })
      .join('');
    box.querySelectorAll('.poiChip').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.cat;
        this.enabled[id] = !this.enabled[id];
        store.set('poiOn', this.enabled);
        this.renderChips();
        this.draw();
      })
    );
  },

  turnOn(silent) {
    this.on = true;
    store.set('poiLayer', true);
    if (App.map.hasLayer(this.markers)) return;
    this.markers.addTo(App.map);
    this.load();
    if (!silent) toast('بنجيب الأماكن حوالينك…');
  },

  turnOff() {
    this.on = false;
    store.set('poiLayer', false);
    if (App.map.hasLayer(this.markers)) App.map.removeLayer(this.markers);
  },

  schedule() {
    if (!this.on) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 700);
  },

  key() {
    const b = App.map.getBounds();
    const z = Math.round(App.map.getZoom());
    const r = (v) => Math.round(v * 100) / 100;
    return z + '_' + r(b.getSouth()) + '_' + r(b.getWest()) + '_' + r(b.getNorth()) + '_' + r(b.getEast());
  },

  async load() {
    if (!this.on || this.busy) return;
    const z = App.map.getZoom();
    if (z < 13) {
      this.items = [];
      this.markers.clearLayers();
      App.setStatus('poi', 'قرّب على المدينة عشان تظهر الأماكن');
      return;
    }
    App.setStatus('poi', null);
    const k = this.key();
    this.lastKey = k;
    this.busy = true;

    const cached = await this.cacheGet(k);
    if (cached) {
      this.apply(cached.items);
      if (Date.now() - cached.ts < 10 * 60 * 1000) {
        this.busy = false;
        return;
      }
    }

    const b = App.map.getBounds();
    const bbox = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((v) => v.toFixed(4)).join(',');
    const body = this.cats.map((c) => 'nwr' + c.q + '(' + bbox + ');').join('');
    const q = '[out:json][timeout:25];(' + body + ');out center 500;';
    try {
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q),
      });
      if (!res.ok) throw new Error('overpass ' + res.status);
      const j = await res.json();
      const items = this.parse(j.elements);
      this.cachePut(k, items);
      if (this.key() === k) this.apply(items);
    } catch (e) {
      if (!cached) {
        App.setStatus('poi', 'مش قادر أجيب الأماكن دلوقتي');
        if (!navigator.onLine) App.setStatus('poi', 'مفيش نت — الأماكن اللي اتجابت قبل كده بس');
      }
    } finally {
      this.busy = false;
    }
  },

  parse(els) {
    const out = [];
    for (const e of els) {
      const t = e.tags || {};
      if (!t.name && !t['name:ar']) continue;
      const cat = this.classify(t);
      if (!cat) continue;
      const lat = e.lat != null ? e.lat : e.center && e.center.lat;
      const lon = e.lon != null ? e.lon : e.center && e.center.lon;
      if (lat == null || lon == null) continue;
      out.push({
        id: e.type + '/' + e.id,
        name: t['name:ar'] || t.name,
        nameEn: t['name:en'] || '',
        cat,
        lat,
        lon,
        tags: { phone: t.phone || t['contact:phone'] || '', open: t.opening_hours || '', street: t['addr:street'] || '' },
      });
    }
    return out;
  },

  classify(t) {
    if (t.amenity === 'restaurant') return 'restaurant';
    if (t.amenity === 'fast_food') return 'fast_food';
    if (t.amenity === 'cafe') return 'cafe';
    if (t.amenity === 'pharmacy') return 'pharmacy';
    if (t.amenity === 'hospital' || t.amenity === 'clinic') return 'hospital';
    if (t.amenity === 'fuel') return 'fuel';
    if (t.amenity === 'place_of_worship') return 'worship';
    if (t.amenity === 'atm' || t.amenity === 'bank') return 'atm';
    if (t.amenity === 'parking') return 'parking';
    if (t.shop === 'supermarket') return 'supermarket';
    if (t.railway === 'station' || t.railway === 'halt' || t.railway === 'subway_entrance') return 'rail';
    return null;
  },

  apply(items) {
    this.items = items;
    const counts = {};
    items.forEach((i) => (counts[i.cat] = (counts[i.cat] || 0) + 1));
    this.counts = counts;
    this.renderChips();
    this.draw();
  },

  draw() {
    if (!this.markers) return;
    this.markers.clearLayers();
    if (!this.on) return;
    const zoom = App.map.getZoom();
    const size = App.map.getSize();
    const pts = [];
    const labels = [];
    let shown = 0;
    for (const it of this.items) {
      if (!this.enabled[it.cat]) continue;
      if (shown > 400) break;
      const p = App.map.latLngToContainerPoint([it.lat, it.lon]);
      if (p.x < -30 || p.y < -30 || p.x > size.x + 30 || p.y > size.y + 30) continue;
      // keep markers from stacking on top of each other
      let near = false;
      for (const q of pts) {
        if (Math.abs(q.x - p.x) < 22 && Math.abs(q.y - p.y) < 22) {
          near = true;
          break;
        }
      }
      if (near) continue;
      pts.push(p);
      shown++;
      const cat = this.cats.find((c) => c.id === it.cat);
      let label = '';
      if (zoom >= 14) {
        let clash = false;
        for (const l of labels) {
          if (Math.abs(l.x - p.x) < 62 && Math.abs(l.y - p.y) < 26) {
            clash = true;
            break;
          }
        }
        if (!clash && labels.length < 45) {
          labels.push(p);
          label = '<div class="poi-label">' + esc(it.name) + '</div>';
        }
      }
      const icon = L.divIcon({
        className: 'poi-wrap',
        html: '<div class="poi" style="--c:' + cat.color + '">' + glyph(cat.glyph) + '</div>' + label,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      const m = L.marker([it.lat, it.lon], { icon, keyboard: false });
      m.on('click', () => this.card(it));
      m.addTo(this.markers);
    }
  },

  card(it) {
    const cat = this.cats.find((c) => c.id === it.cat);
    const me = App.state.pos;
    const dist = me ? haversine(me, { lat: it.lat, lng: it.lon }) : null;
    App.showPlaceCard({
      name: it.name,
      sub: cat.label + (it.nameEn ? ' · ' + it.nameEn : ''),
      dist,
      meta: it.tags.open || it.tags.street || '',
      lat: it.lat,
      lon: it.lon,
      color: cat.color,
    });
  },

  /* ---------- cache ---------- */
  async cacheGet(k) {
    try {
      const db = await Tiles.open();
      if (!db.objectStoreNames.contains('poi')) return null;
      return await new Promise((res) => {
        const g = db.transaction('poi', 'readonly').objectStore('poi').get(k);
        g.onsuccess = () => res(g.result || null);
        g.onerror = () => res(null);
      });
    } catch (e) {
      return null;
    }
  },

  async cachePut(k, items) {
    try {
      const db = await Tiles.open();
      if (!db.objectStoreNames.contains('poi')) return;
      const tx = db.transaction('poi', 'readwrite');
      tx.objectStore('poi').put({ ts: Date.now(), items }, k);
    } catch (e) {
      /* ignore */
    }
  },
};

const GLYPHS = {
  fork: '<path d="M8 3v7a2 2 0 0 0 4 0V3M10 10v11M16 3c-1.5 1.5-1.5 5 0 6.5V21"/>',
  cup: '<path d="M4 8h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8zM16 9h2.5a2.5 2.5 0 0 1 0 5H16"/><path d="M4 21h14"/>',
  burger: '<path d="M4 10a8 8 0 0 1 16 0M3 14h18M4 18h16"/>',
  cross: '<path d="M10 3h4v6h6v4h-6v6h-4v-6H4V9h6z"/>',
  hosp: '<path d="M12 3v18M3 12h18"/>',
  pump: '<path d="M5 21V6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v15M3 21h13"/><path d="M14 9h3a2 2 0 0 1 2 2v6a1.6 1.6 0 0 0 3 0v-6l-3-3"/>',
  dome: '<path d="M4 20h16M6 20v-6a6 6 0 0 1 12 0v6M12 4v3M9.5 7h5"/>',
  card: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/>',
  cart: '<path d="M3 5h2l2.5 10h10L20 8H6"/><circle cx="9" cy="19" r="1.4"/><circle cx="17" cy="19" r="1.4"/>',
  park: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 16V8h3a2.5 2.5 0 0 1 0 5h-3"/>',
  train: '<rect x="5" y="3" width="14" height="13" rx="3"/><path d="M5 11h14M9 20l2-3M15 20l-2-3"/><circle cx="9.5" cy="13.5" r="0.9"/><circle cx="14.5" cy="13.5" r="0.9"/>',
};

function glyph(name) {
  return '<svg viewBox="0 0 24 24">' + (GLYPHS[name] || GLYPHS.cross) + '</svg>';
}
