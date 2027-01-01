/* مسار — offline area download */
'use strict';

const Offline = {
  center: null,
  radius: 5,
  zmax: 15,
  zmin: 11,
  busy: false,

  init() {
    this.center = { mode: 'map' };
    $$('#offRadius .chip').forEach((b) =>
      b.addEventListener('click', () => {
        $$('#offRadius .chip').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        this.radius = +b.dataset.r;
        this.estimate();
      })
    );
    $$('#offZoom .chip').forEach((b) =>
      b.addEventListener('click', () => {
        $$('#offZoom .chip').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        this.zmax = +b.dataset.z;
        this.estimate();
      })
    );
    $('#offCenterMap').addEventListener('click', () => {
      $('#offCenterMap').classList.add('on');
      $('#offCenterMe').classList.remove('on');
      this.center = { mode: 'map' };
      this.estimate();
    });
    $('#offCenterMe').addEventListener('click', () => {
      $('#offCenterMe').classList.add('on');
      $('#offCenterMap').classList.remove('on');
      this.center = { mode: 'me' };
      this.estimate();
    });
    $('#offGo').addEventListener('click', () => this.download());
    this.renderList();
  },

  pickCenter() {
    if (this.center.mode === 'me') {
      const p = App.state.pos;
      if (!p) return null;
      return { lat: p.lat, lng: p.lng, label: 'موقعي' };
    }
    const c = App.map.getCenter();
    return { lat: c.lat, lng: c.lng, label: 'مركز الخريطة' };
  },

  tilesFor(center, radiusKm, zmin, zmax) {
    const urls = [];
    const dLat = radiusKm / 111.0;
    const dLng = radiusKm / (111.0 * Math.cos((center.lat * Math.PI) / 180));
    const north = center.lat + dLat, south = center.lat - dLat;
    const west = center.lng - dLng, east = center.lng + dLng;
    for (let z = zmin; z <= zmax; z++) {
      const x0 = lon2tile(west, z), x1 = lon2tile(east, z);
      const y0 = lat2tile(north, z), y1 = lat2tile(south, z);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          urls.push(TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y));
        }
      }
    }
    return urls;
  },

  estimate() {
    const c = this.pickCenter();
    const box = $('#offEstimate');
    if (!c) {
      box.innerHTML = 'محتاج موقعك الأول عشان أنزّل حواليه — دوس «موقعي».';
      return;
    }
    const urls = this.tilesFor(c, this.radius, this.zmin, this.zmax);
    const mb = (urls.length * 15) / 1024;
    this._plan = { c, urls };
    box.innerHTML =
      'المنطقة: <b>' + esc(c.label) + '</b> · نصف القطر ' + this.radius + ' كم<br>' +
      'عدد البلاطات: <b>' + urls.length.toLocaleString('ar-EG') + '</b> · الحجم التقديري: <b>' +
      (mb < 1 ? Math.round(mb * 1024) + ' ك.ب' : mb.toFixed(1) + ' م.ب') + '</b>';
  },

  async download() {
    if (this.busy) return;
    this.estimate();
    if (!this._plan) return;
    const { c, urls } = this._plan;
    if (urls.length > 9000) {
      toast('المنطقة كبيرة أوي — صغّر نصف القطر أو مستوى التفاصيل');
      return;
    }
    this.busy = true;
    const btn = $('#offGo');
    btn.disabled = true;
    $('#offProgress').hidden = false;
    const bar = $('#offProgress .bar i');
    const pct = $('#offProgress span');
    let done = 0, ok = 0, bytes = 0;
    const queue = urls.slice();
    const worker = async () => {
      while (queue.length) {
        const url = queue.shift();
        try {
          const hit = await Tiles.get(url);
          if (hit) {
            ok++;
          } else {
            const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
            if (r.ok) {
              const b = await r.blob();
              bytes += b.size;
              await Tiles.put(url, b);
              ok++;
            }
          }
        } catch (e) {
          /* offline tile: skip */
        }
        done++;
        if (done % 3 === 0 || done === urls.length) {
          const p = Math.round((done / urls.length) * 100);
          bar.style.width = p + '%';
          pct.textContent = p + '%';
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    const areas = store.get('areas', []);
    areas.unshift({
      id: 'a' + Date.now(),
      lat: +c.lat.toFixed(5),
      lng: +c.lng.toFixed(5),
      radius: this.radius,
      zmax: this.zmax,
      count: ok,
      bytes: bytes,
      label: c.label,
      ts: Date.now(),
    });
    store.set('areas', areas.slice(0, 20));
    this.busy = false;
    btn.disabled = false;
    setTimeout(() => ($('#offProgress').hidden = true), 900);
    this.renderList();
    toast('خلص التنزيل — ' + ok.toLocaleString('ar-EG') + ' بلاطة متخزنة');
  },

  renderList() {
    const box = $('#areaList');
    const areas = store.get('areas', []);
    if (!areas.length) {
      box.innerHTML = '<div class="empty">مفيش مناطق منزّلة</div>';
      return;
    }
    box.innerHTML = areas
      .map((a) => {
        const d = new Date(a.ts);
        return (
          '<div class="item" data-id="' + a.id + '">' +
          '<div class="meta"><b>' + esc(a.label) + ' · ' + a.radius + ' كم</b><small>' +
          a.count.toLocaleString('ar-EG') + ' بلاطة · ' + (a.bytes / 1048576).toFixed(1) + ' م.ب · ' +
          d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' }) + '</small></div>' +
          '<button class="show" aria-label="روح للمنطقة"><svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/></svg></button>' +
          '<button class="del" aria-label="امسح"><svg viewBox="0 0 24 24"><path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13"/></svg></button>' +
          '</div>'
        );
      })
      .join('');
    box.querySelectorAll('.item').forEach((el) => {
      const id = el.dataset.id;
      const a = store.get('areas', []).find((x) => x.id === id);
      el.querySelector('.show').addEventListener('click', () => {
        hideSheets();
        App.map.setView([a.lat, a.lng], a.zmax - 1);
      });
      el.querySelector('.del').addEventListener('click', async () => {
        const urls = this.tilesFor({ lat: a.lat, lng: a.lng }, a.radius, this.zmin, a.zmax);
        for (const u of urls) await Tiles.del(u);
        store.set('areas', store.get('areas', []).filter((x) => x.id !== id));
        this.renderList();
        toast('اتمسحت المنطقة');
      });
    });
  },
};

function lon2tile(lon, z) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z));
}
function lat2tile(lat, z) {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, z));
}
