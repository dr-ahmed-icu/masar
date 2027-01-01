/* مسار — search (Nominatim), routing (Valhalla / OSRM), turn-by-turn */
'use strict';

const Search = {
  timer: null,
  lastResults: [],

  onInput(q) {
    clearTimeout(this.timer);
    const query = q.trim();
    $('#searchClear').hidden = !query;
    if (query.length < 2) {
      $('#searchResults').innerHTML = '<div class="empty">اكتب حرفين على الأقل</div>';
      return;
    }
    $('#searchResults').innerHTML = '<div class="empty">بندوّر…</div>';
    showSheet('sheetSearch');
    this.timer = setTimeout(() => this.run(query), 420);
  },

  async run(query) {
    const c = App.map.getCenter();
    const d = 0.6;
    const url =
      'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=15&accept-language=ar' +
      '&viewbox=' + [c.lng - d, c.lat + d, c.lng + d, c.lat - d].join(',') +
      '&q=' + encodeURIComponent(query);
    let list = [];
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' } });
      list = await r.json();
    } catch (e) {
      list = [];
    }
    // places already on the map that match the same words
    const q = query.replace(/^ال/, '').toLowerCase();
    const poiHits = [];
    if (typeof POI !== 'undefined' && POI.items.length) {
      for (const it of POI.items) {
        const nm = (it.name || '').toLowerCase();
        if (nm && (nm.includes(q) || q.includes(nm)) && !poiHits.some((x) => x.id === it.id)) {
          poiHits.push(it);
          if (poiHits.length >= 6) break;
        }
      }
    }
    const merged = poiHits
      .map((it) => ({
        name: it.name,
        display_name: (POI.cats.find((c) => c.id === it.cat) || {}).label + ' · ' + it.name,
        lat: it.lat,
        lon: it.lon,
        type: 'place',
        _poi: it,
      }))
      .concat(list);
    this.lastResults = merged;
    this.render(merged, query);
    if (!merged.length) $('#searchResults').innerHTML = '<div class="empty">مفيش نتايج لـ «' + esc(query) + '»</div>';
  },

  render(list, query) {
    const box = $('#searchResults');
    if (!list.length) {
      box.innerHTML = '<div class="empty">مفيش نتايج لـ «' + esc(query) + '»</div>';
      return;
    }
    box.innerHTML = list
      .map((p, i) => {
        const main = (p.name || p.display_name.split(',')[0] || '').trim();
        const rest = p.display_name.replace(main, '').replace(/^,\s*/, '');
        return (
          '<div class="item" data-i="' + i + '">' +
          '<div class="meta"><b>' + esc(main) + '</b><small>' + esc(rest.slice(0, 90)) + '</small></div>' +
          '<button class="go" aria-label="اذهب"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>' +
          '</div>'
        );
      })
      .join('');
    box.querySelectorAll('.item').forEach((el) => {
      el.addEventListener('click', () => {
        const p = this.lastResults[+el.dataset.i];
        if (p._poi) {
          hideSheets();
          POI.card(p._poi);
        } else {
          this.pick(p);
        }
      });
    });
  },

  pick(p) {
    const latlng = [parseFloat(p.lat), parseFloat(p.lon)];
    const name = (p.name || p.display_name.split(',')[0] || '').trim();
    const me = App.state.pos;
    hideSheets();
    App.showPlaceCard({
      name,
      sub: p.type ? p.type : '',
      dist: me ? haversine(me, { lat: latlng[0], lng: latlng[1] }) : null,
      meta: (p.display_name || '').replace(name, '').replace(/^,\s*/, '').slice(0, 120),
      lat: latlng[0],
      lon: latlng[1],
    });
  },

  async reverse(latlng) {
    try {
      const r = await fetch(
        'https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=ar&zoom=18&lat=' +
          latlng.lat + '&lon=' + latlng.lng
      );
      const p = await r.json();
      const name = (p.name || (p.display_name || '').split(',')[0] || '').trim();
      return { name: name || 'نقطة على الخريطة', full: p.display_name || '' };
    } catch (e) {
      return { name: 'نقطة على الخريطة', full: '' };
    }
  },
};

/* ---------------------------------------------------------------- routing */
const Route = {
  data: null,
  line: null,
  shape: null,
  cum: null,
  maneuvers: [],
  total: 0,
  totalTime: 0,
  nearestIdx: 0,
  offCount: 0,

  open(toName) {
    const to = App.state.dest;
    $('#routeTo').value = to ? to.name : '';
    $('#routeFrom').value = App.state.pos ? 'موقعي الحالي' : 'موقعي الحالي (لسه بيحمّل)';
    showSheet('sheetRoute');
  },

  setProfile(p) {
    App.state.profile = p;
    $$('#profileSeg button').forEach((b) => b.classList.toggle('on', b.dataset.profile === p));
    if (this.data) this.calculate(true);
  },

  async calculate(silent) {
    const dest = App.state.dest;
    if (!dest) {
      toast('اختار مكان الأول');
      return;
    }
    const pos = App.state.pos;
    const origin = pos ? { lat: pos.lat, lng: pos.lng } : App.state.origin;
    if (!origin) {
      toast('محتاج موقعك الحالي — دوس «موقعي»');
      return;
    }
    const btn = $('#routeGo');
    btn.disabled = true;
    btn.textContent = 'بنجهّز المسار…';
    try {
      const r = await this.fetchRoute(origin, dest);
      this.data = r;
      this.draw(r, origin, dest);
      this.renderSummary(r);
      if (!silent) toast('المسار جاهز');
    } catch (e) {
      console.error(e);
      $('#routeResult').hidden = false;
      $('#routeResult').innerHTML = '<div class="empty">مش قادر أحسب المسار دلوقتي — تأكد من الإنترنت وحاول تاني</div>';
    } finally {
      btn.disabled = false;
      btn.textContent = 'احسب المسار';
    }
  },

  async fetchRoute(origin, dest) {
    const costing = App.state.profile === 'pedestrian' ? 'pedestrian' : 'auto';
    const body = {
      locations: [
        { lat: origin.lat, lon: origin.lng },
        { lat: dest.lat, lon: dest.lng },
      ],
      costing,
      units: 'kilometers',
      language: 'en-US',
      directions_options: { units: 'kilometers' },
    };
    const res = await fetch('https://valhalla1.openstreetmap.de/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('valhalla ' + res.status);
    const j = await res.json();
    const trip = j.trip;
    const shape = decodeShape(trip.legs[0].shape);
    const maneuvers = [];
    let cum = 0;
    for (const leg of trip.legs) {
      for (const m of leg.maneuvers) {
        cum += m.length * 1000;
        maneuvers.push({
          type: m.type,
          street: (m.street_names && m.street_names[0]) || '',
          instruction: m.instruction,
          length: m.length * 1000,
          time: m.time,
          endDist: cum,
        });
      }
    }
    return {
      shape,
      distance: trip.summary.length * 1000,
      time: trip.summary.time,
      maneuvers,
      provider: 'Valhalla · OpenStreetMap',
    };
  },

  draw(r, origin, dest) {
    const grp = App.layers.route;
    grp.clearLayers();
    const latlngs = r.shape;
    L.polyline(latlngs, { color: '#0a2540', weight: 11, opacity: 0.75, lineCap: 'round' }).addTo(grp);
    this.line = L.polyline(latlngs, { color: '#37d6a8', weight: 6, opacity: 1, lineCap: 'round' }).addTo(grp);
    App.layers.marker.clearLayers();
    if (Geo.dot) {
      App.layers.marker.addLayer(Geo.dot);
      App.layers.marker.addLayer(Geo.accCircle);
    }
    L.marker([origin.lat, origin.lng], { icon: pinIcon('#2b8cff'), keyboard: false }).addTo(grp);
    L.marker([dest.lat, dest.lng], { icon: pinIcon('#ff5d5d'), keyboard: false }).addTo(grp);
    App.map.fitBounds(this.line.getBounds(), { padding: [50, 90], animate: true });
    Geo.follow = false;
    this.shape = r.shape;
    this.cum = cumulative(r.shape);
    this.total = r.distance;
    this.totalTime = r.time;
    this.maneuvers = r.maneuvers;
  },

  renderSummary(r) {
    const box = $('#routeResult');
    box.hidden = false;
    const steps = r.maneuvers
      .map((m, i) => {
        return (
          '<div class="step"><div class="n">' + (i + 1) + '</div><div class="t">' +
          esc(maneuverText(m)) + '</div><div class="d">' + fmtDist(m.length) + '</div></div>'
        );
      })
      .join('');
    box.innerHTML =
      '<div class="resSummary">' +
      '<div><b>' + fmtDist(r.distance) + '</b><small>المسافة</small></div>' +
      '<div><b>' + fmtDur(r.time) + '</b><small>الوقت المتوقع</small></div>' +
      '</div>' +
      '<button id="navStart" class="primary">ابدأ الملاحة</button>' +
      '<div class="steps">' + steps + '</div>' +
      '<div class="attrib">بيانات الخرائط © مساهمو OpenStreetMap · حساب المسار: ' + esc(r.provider) + '</div>';
    $('#navStart').addEventListener('click', () => this.startNav());
  },

  startNav() {
    if (!this.data) return;
    hideSheets();
    App.state.navigating = true;
    Geo.follow = true;
    this.nearestIdx = 0;
    this.offCount = 0;
    $('#navBanner').hidden = false;
    App.map.setView([App.state.pos.lat, App.state.pos.lng], 17, { animate: true });
    this.updateNav();
  },

  stopNav() {
    App.state.navigating = false;
    $('#navBanner').hidden = true;
    Geo.follow = false;
  },

  onFix(here) {
    if (!App.state.navigating || !this.shape) return;
    // nearest point on the route (search a window around the last index)
    let best = null;
    const n = this.shape.length;
    const from = Math.max(0, this.nearestIdx - 40);
    const to = Math.min(n - 1, this.nearestIdx + 400);
    for (let i = from; i <= to; i++) {
      const d = haversine(here, this.shape[i]);
      if (best === null || d < best.d) best = { d, i };
    }
    if (!best) return;
    this.nearestIdx = best.i;
    if (best.d > 60) {
      this.offCount++;
      if (this.offCount >= 3) {
        this.offCount = 0;
        this.reroute(here);
      }
    } else {
      this.offCount = 0;
    }
    this.updateNav(here, this.cum[best.i]);
  },

  async reroute(here) {
    toast('خرجت عن المسار — بعيد الحساب');
    try {
      const dest = App.state.dest;
      const r = await this.fetchRoute(here, dest);
      this.data = r;
      this.draw(r, here, dest);
      this.nearestIdx = 0;
      this.renderSummary(r);
      Geo.follow = true;
    } catch (e) {
      toast('مش قادر أعيد حساب المسار');
    }
  },

  updateNav(here, along) {
    if (along == null) {
      const p = App.state.pos;
      if (!p) return;
      along = 0;
    }
    const remaining = Math.max(0, this.total - along);
    let next = null;
    for (const m of this.maneuvers) {
      if (m.endDist > along + 1) {
        next = m;
        break;
      }
    }
    const banner = $('#navBanner');
    if (!next) {
      $('#navInstruction').textContent = 'وصلت';
      $('#navNext').textContent = 'المكان المقصود على ' + (App.state.dest ? App.state.dest.name : '');
      $('#navIco').innerHTML = iconFor('arrive');
      return;
    }
    const toTurn = Math.max(0, next.endDist - along);
    $('#navIco').innerHTML = iconFor(next.type);
    $('#navInstruction').textContent = maneuverText(next);
    const eta = new Date(Date.now() + (remaining / Math.max(1, this.total)) * this.totalTime * 1000);
    $('#navNext').textContent =
      'بعد ' + fmtDist(toTurn) + ' · فاضل ' + fmtDist(remaining) + ' · الوصول ' +
      eta.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  },
};

/* ---------------------------------------------------------------- helpers */
function cumulative(pts) {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + haversine(pts[i - 1], pts[i]));
  return out;
}

function decodeShape(str) {
  // Valhalla polyline6
  let index = 0, lat = 0, lng = 0;
  const out = [];
  while (index < str.length) {
    let b, shift = 0, result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0;
    result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    out.push([lat / 1e6, lng / 1e6]);
  }
  return out;
}

const MANEUVER_TEXT = {
  1: 'ابدأ', 2: 'ابدأ ناحية اليمين', 3: 'ابدأ ناحية الشمال', 4: 'وصلت',
  5: 'الوصول على اليمين', 6: 'الوصول على الشمال', 7: 'كمّل على', 8: 'كمّل',
  9: 'انعطف قليلًا لليمين', 10: 'انعطف يمينًا', 11: 'انعطف بحدة لليمين',
  12: 'دور حول نفسك لليمين', 13: 'دور حول نفسك للشمال', 14: 'انعطف بحدة للشمال',
  15: 'انعطف شمالًا', 16: 'انعطف قليلًا للشمال', 17: 'خد المخرج', 18: 'خد المخرج يمين',
  19: 'خد المخرج شمال', 20: 'خروج يمين', 21: 'خروج شمال', 22: 'كمّل مستقيم',
  23: 'خليك يمين', 24: 'خليك شمال', 25: 'ادخل الطريق', 26: 'ادخل الدوار',
  27: 'اخرج من الدوار', 28: 'معدية', 29: 'نهاية المعدية', 37: 'كمّل',
  38: 'ادخل يمين', 39: 'ادخل شمال',
};

function maneuverText(m) {
  const base = MANEUVER_TEXT[m.type] || 'كمّل';
  if (m.type === 4 || m.type === 5 || m.type === 6) return base;
  if (m.street) return base + ' على ' + m.street;
  return base;
}

function iconFor(type) {
  if ([4, 5, 6].includes(type)) return '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/></svg>';
  if ([9, 10, 11, 12, 18, 20, 23, 38].includes(type)) return '<svg viewBox="0 0 24 24"><path d="M8 20V9a4 4 0 0 1 4-4h5"/><path d="M14 2l3 3-3 3"/></svg>';
  if ([13, 14, 15, 16, 19, 21, 24, 39].includes(type)) return '<svg viewBox="0 0 24 24"><path d="M16 20V9a4 4 0 0 0-4-4H7"/><path d="M10 2L7 5l3 3"/></svg>';
  if ([26, 27].includes(type)) return '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7.5"/><path d="M12 4.5v3M12 16.5v3M4.5 12h3M16.5 12h3"/></svg>';
  return '<svg viewBox="0 0 24 24"><path d="M12 20V5"/><path d="M7 10l5-5 5 5"/></svg>';
}

function pinIcon(color) {
  return L.divIcon({
    className: 'pin-wrap',
    html:
      '<svg viewBox="0 0 24 32" width="26" height="34"><path d="M12 1.5c-5 0-9 3.9-9 8.8 0 6.3 9 20.2 9 20.2s9-13.9 9-20.2c0-4.9-4-8.8-9-8.8z" fill="' +
      color + '" stroke="rgba(0,0,0,.35)" stroke-width="1"/><circle cx="12" cy="10.3" r="3.3" fill="#0b1119"/></svg>',
    iconSize: [26, 34],
    iconAnchor: [13, 34],
  });
}
