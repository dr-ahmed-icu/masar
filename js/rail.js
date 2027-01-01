/* مسار — Egypt rail network layer */
'use strict';

const Rail = {
  data: null,
  loaded: false,
  on: false,
  hi: null,

  async toggle(on) {
    if (on) {
      if (!this.loaded) {
        try {
          const r = await fetch('data/rail.json');
          this.data = await r.json();
          this.loaded = true;
        } catch (e) {
          toast('ملف القطارات مش موجود');
          $('#railToggle').checked = false;
          return;
        }
        this.render();
      }
      App.map.addLayer(App.layers.rail);
      this.on = true;
    } else {
      App.map.removeLayer(App.layers.rail);
      this.on = false;
    }
  },

  render() {
    const grp = App.layers.rail;
    grp.clearLayers();
    const renderer = L.canvas({ padding: 0.4 });
    for (const line of this.data.lines) {
      L.polyline(line.coords, {
        color: '#e8b23a',
        weight: 3,
        opacity: 0.9,
        renderer,
        interactive: false,
      }).addTo(grp);
    }
    const self = this;
    this.data.stations.forEach((st, i) => {
      const m = L.circleMarker([st.lat, st.lon], {
        radius: 4.5,
        color: '#e8b23a',
        weight: 2,
        fillColor: '#101823',
        fillOpacity: 1,
        renderer,
      }).addTo(grp);
      m.on('click', () => self.stationSheet(i));
    });
  },

  stationSheet(i) {
    const st = this.data.stations[i];
    const seq = st.seq.map((k) => this.data.stations[k]);
    const first = seq[0], last = seq[seq.length - 1];
    $('#stName').textContent = st.name;
    $('#stLine').textContent =
      (first.name === last.name ? first.name : first.name + ' ← ' + last.name) +
      ' · ' + seq.length + ' محطة';
    $('#stSeq').innerHTML = seq
      .map((s, k) => {
        return (
          '<div class="stn' + (k === st.pos ? ' now' : '') + '">' +
          '<div class="pin"></div><div class="nm">' + esc(s.name) +
          (s.nameEn ? '<span class="en">' + esc(s.nameEn) + '</span>' : '') + '</div></div>'
        );
      })
      .join('');
    this._current = i;
    showSheet('sheetStation');
    $('#stSeq').scrollTop = Math.max(0, st.pos * 38 - 120);
  },

  showLine() {
    const st = this.data.stations[this._current];
    const seq = st.seq.map((k) => this.data.stations[k]);
    if (this.hi) App.map.removeLayer(this.hi);
    const grp = L.layerGroup();
    const geom = st.path != null && this.data.paths[st.path] ? this.data.paths[st.path] : seq.map((s) => [s.lat, s.lon]);
    L.polyline(geom, { color: '#37d6a8', weight: 5, opacity: 0.95 }).addTo(grp);
    L.circleMarker([st.lat, st.lon], { radius: 7, color: '#37d6a8', weight: 3, fillColor: '#0b1119', fillOpacity: 1 }).addTo(grp);
    grp.addTo(App.map);
    this.hi = grp;
    App.map.fitBounds(L.latLngBounds(geom), { padding: [40, 80] });
    hideSheets();
  },

  routeHere() {
    const st = this.data.stations[this._current];
    App.setDestination({ lat: st.lat, lng: st.lng, name: st.name });
    App.showDestMarker();
    hideSheets();
    Route.open(st.name);
  },
};
