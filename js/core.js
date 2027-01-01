/* مسار — core: state, helpers, map, tile cache, sheets */
'use strict';

const App = {
  map: null,
  state: {
    profile: 'auto',
    railOn: false,
    speedOn: true,
    trailOn: true,
    dest: null,
    origin: null,
    recording: false,
    navigating: false,
  },
  layers: {},
  el: {},
};

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_CACHE = 'masar-tiles-v1';
const OSM_ATTR = '© مساهمو OpenStreetMap';

/* ---------------- small helpers ---------------- */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

function haversine(a, b) {
  const R = 6371000, p = Math.PI / 180;
  const dLat = (b.lat - a.lat) * p;
  const dLon = (b.lng - a.lng) * p;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * p) * Math.cos(b.lat * p) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

function fmtDist(m) {
  if (m == null || isNaN(m)) return '—';
  if (m < 950) return Math.round(m / 10) * 10 + ' م';
  return (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' كم';
}

function fmtDur(s) {
  if (s == null || isNaN(s)) return '—';
  const m = Math.round(s / 60);
  if (m < 60) return m + ' دقيقة';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h + ' ساعة' + (r ? ' و' + r + ' د' : '');
}

function fmtClock(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('masar.' + k);
      return v == null ? d : JSON.parse(v);
    } catch (e) {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('masar.' + k, JSON.stringify(v));
    } catch (e) {
      /* quota */
    }
  },
};

let toastTimer = null;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

/* ---------------- sheets ---------------- */
let openSheet = null;
function showSheet(id) {
  $$('.sheet').forEach((s) => (s.hidden = s.id !== id));
  $('#scrim').hidden = false;
  openSheet = id;
}
function hideSheets() {
  $$('.sheet').forEach((s) => (s.hidden = true));
  $('#scrim').hidden = true;
  openSheet = null;
}

/* ---------------- offline-capable tile layer ---------------- */
const Tiles = {
  db: null,
  async open() {
    if (this.db) return this.db;
    if (!window.indexedDB) throw new Error('no-idb');
    this.db = await new Promise((res, rej) => {
      const r = indexedDB.open('masar-tiles', 2);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains('tiles')) r.result.createObjectStore('tiles');
        if (!r.result.objectStoreNames.contains('poi')) r.result.createObjectStore('poi');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this.db;
  },
  async get(url) {
    try {
      const db = await this.open();
      return await new Promise((res) => {
        const g = db.transaction('tiles', 'readonly').objectStore('tiles').get(url);
        g.onsuccess = () => res(g.result || null);
        g.onerror = () => res(null);
      });
    } catch (e) {
      return null;
    }
  },
  async put(url, blob) {
    try {
      const db = await this.open();
      return await new Promise((res) => {
        const tx = db.transaction('tiles', 'readwrite');
        tx.objectStore('tiles').put(blob, url);
        tx.oncomplete = () => res(true);
        tx.onerror = () => res(false);
        tx.onabort = () => res(false);
      });
    } catch (e) {
      return false;
    }
  },
  async del(url) {
    try {
      const db = await this.open();
      return await new Promise((res) => {
        const tx = db.transaction('tiles', 'readwrite');
        tx.objectStore('tiles').delete(url);
        tx.oncomplete = () => res(true);
        tx.onerror = () => res(false);
      });
    } catch (e) {
      return false;
    }
  },
  async count() {
    try {
      const db = await this.open();
      return await new Promise((res) => {
        const g = db.transaction('tiles', 'readonly').objectStore('tiles').count();
        g.onsuccess = () => res(g.result || 0);
        g.onerror = () => res(0);
      });
    } catch (e) {
      return 0;
    }
  },
};

const blankTile = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#0e1521';
  g.fillRect(0, 0, 256, 256);
  return c.toDataURL();
})();

async function getTileBlob(url) {
  const hit = await Tiles.get(url);
  if (hit) return hit;
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error('tile ' + res.status);
  const blob = await res.blob();
  Tiles.put(url, blob);
  return blob;
}

const CachedTileLayer = L.TileLayer.extend({
  createTile(coords, done) {
    const img = document.createElement('img');
    img.alt = '';
    img.setAttribute('role', 'presentation');
    const url = this.getTileUrl(coords);
    let settled = false;
    img.onload = () => {
      if (!settled) {
        settled = true;
        done(null, img);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        img.src = blankTile;
        done(null, img);
      }
    };
    getTileBlob(url)
      .then((b) => {
        img.src = URL.createObjectURL(b);
      })
      .catch(() => {
        if (typeof App !== 'undefined' && App.noteTileFailure) App.noteTileFailure();
        img.src = blankTile;
      });
    return img;
  },
});

/* ---------------- map ---------------- */
function initMap() {
  const map = L.map('map', {
    zoomControl: false,
    attributionControl: false,
    preferCanvas: true,
    tap: false,
    zoomSnap: 0.25,
  }).setView([30.9703, 31.1702], 12);

  App.layers.tiles = new CachedTileLayer(TILE_URL, {
    maxZoom: 19,
    minZoom: 3,
    detectRetina: false,
    crossOrigin: true,
  }).addTo(map);

  App.layers.rail = L.layerGroup();
  App.layers.marker = L.layerGroup().addTo(map);
  App.layers.route = L.layerGroup().addTo(map);
  App.layers.track = L.layerGroup().addTo(map);

  L.control
    .attribution({ position: 'bottomleft', prefix: false })
    .addAttribution(OSM_ATTR)
    .addTo(map);

  App.map = map;
  return map;
}

function setCenterIcon() {
  // nothing: the app keeps the map where the user left it
}
