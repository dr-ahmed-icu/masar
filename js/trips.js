/* مسار — trip recording */
'use strict';

const Trips = {
  points: [],
  startTs: 0,
  dist: 0,
  max: 0,
  line: null,
  timer: null,

  start() {
    if (App.state.recording) return;
    App.state.recording = true;
    this.points = [];
    this.startTs = Date.now();
    this.dist = 0;
    this.max = 0;
    if (App.state.pos) this.push(App.state.pos);
    this.line = L.polyline([], { color: '#ffb020', weight: 5, opacity: 0.9 }).addTo(App.layers.track);
    $('#recBtn').textContent = 'أوقف التسجيل واحفظ';
    $('#recBtn').classList.add('on');
    $$('#bottombar button').forEach((b) => b.classList.toggle('on', b.dataset.act === 'record'));
    this.timer = setInterval(() => this.tick(), 1000);
    toast('بدأ التسجيل');
  },

  push(here) {
    const p = { lat: +here.lat.toFixed(6), lng: +here.lng.toFixed(6), t: Date.now(), acc: Math.round(here.acc || 0) };
    if (p.acc > 120) return; // skip junk fixes
    const last = this.points[this.points.length - 1];
    if (last) {
      const d = haversine(last, p);
      if (d < 2 && p.t - last.t < 4000) return;
      if (d / ((p.t - last.t) / 1000) > 70) return; // teleport
      this.dist += d;
    }
    this.points.push(p);
    if (App.state.trailOn && this.line) {
      this.line.setLatLngs(this.points.map((q) => [q.lat, q.lng]));
    }
  },

  addPoint(here, kmh) {
    if (!App.state.recording) return;
    this.push(here);
    if (kmh > this.max) this.max = kmh;
    this.render();
  },

  tick() {
    if (App.state.recording) this.render();
  },

  render() {
    const dur = Date.now() - this.startTs;
    $('#recDist').textContent = (this.dist / 1000).toFixed(2);
    $('#recTime').textContent = fmtClock(dur);
    const avg = dur > 5000 ? (this.dist / 1000) / (dur / 3600000) : 0;
    $('#recAvg').textContent = avg.toFixed(0);
    $('#recMax').textContent = this.max.toFixed(0);
  },

  stop() {
    if (!App.state.recording) return;
    App.state.recording = false;
    clearInterval(this.timer);
    $('#recBtn').textContent = 'ابدأ التسجيل';
    $('#recBtn').classList.remove('on');
    $$('#bottombar button').forEach((b) => b.classList.remove('on'));
    const dur = Date.now() - this.startTs;
    if (this.points.length < 2 || this.dist < 30) {
      toast('الرحلة قصيرة جدًا — مش هتتحفظ');
      if (this.line) {
        App.layers.track.removeLayer(this.line);
        this.line = null;
      }
      this.render();
      return;
    }
    // thin the track so storage stays small
    const pts = this.points.filter((p, i) => i === 0 || i === this.points.length - 1 || i % 2 === 0);
    const trip = {
      id: 't' + Date.now(),
      ts: this.startTs,
      dist: Math.round(this.dist),
      dur: Math.round(dur / 1000),
      max: Math.round(this.max),
      avg: Math.round(this.dist / 1000 / (dur / 3600000)),
      pts,
    };
    const all = store.get('trips', []);
    all.unshift(trip);
    store.set('trips', all.slice(0, 40));
    this.renderList();
    toast('اتحفظت الرحلة');
    this.line = null;
  },

  renderList() {
    const box = $('#tripList');
    const all = store.get('trips', []);
    if (!all.length) {
      box.innerHTML = '<div class="empty">مفيش رحلات محفوظة لسه</div>';
      return;
    }
    box.innerHTML = all
      .map((t) => {
        const d = new Date(t.ts);
        const when = d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' }) + ' · ' +
          d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
        return (
          '<div class="item" data-id="' + t.id + '">' +
          '<div class="meta"><b>' + esc(when) + '</b><small>' + (t.dist / 1000).toFixed(2) + ' كم · ' +
          fmtDur(t.dur) + ' · متوسط ' + t.avg + ' كم/س</small></div>' +
          '<button class="show" aria-label="اعرض"><svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/></svg></button>' +
          '<button class="del" aria-label="امسح"><svg viewBox="0 0 24 24"><path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13"/></svg></button>' +
          '</div>'
        );
      })
      .join('');
    box.querySelectorAll('.item').forEach((el) => {
      const id = el.dataset.id;
      el.querySelector('.show').addEventListener('click', () => this.show(id));
      el.querySelector('.del').addEventListener('click', () => {
        store.set('trips', store.get('trips', []).filter((t) => t.id !== id));
        this.renderList();
        toast('اتمسحت');
      });
    });
  },

  show(id) {
    const t = store.get('trips', []).find((x) => x.id === id);
    if (!t) return;
    hideSheets();
    App.layers.track.clearLayers();
    const line = L.polyline(t.pts.map((p) => [p.lat, p.lng]), { color: '#ffb020', weight: 5, opacity: 0.95 }).addTo(App.layers.track);
    L.marker([t.pts[0].lat, t.pts[0].lng], { icon: pinIcon('#37d6a8'), keyboard: false }).addTo(App.layers.track);
    L.marker([t.pts[t.pts.length - 1].lat, t.pts[t.pts.length - 1].lng], { icon: pinIcon('#ff5d5d'), keyboard: false }).addTo(App.layers.track);
    App.map.fitBounds(line.getBounds(), { padding: [50, 90] });
    toast((t.dist / 1000).toFixed(2) + ' كم · ' + fmtDur(t.dur));
  },
};
