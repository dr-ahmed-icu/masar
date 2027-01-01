/* مسار — app wiring */
'use strict';

(function () {
  const chips = new Map();

  App.setStatus = function (key, msg) {
    if (msg) chips.set(key, msg);
    else chips.delete(key);
    const box = document.getElementById('statusChips');
    box.innerHTML = Array.from(chips.values())
      .map((m) => '<div class="chipStatus">' + esc(m) + '</div>')
      .join('');
  };

  App.setDestination = function (d) {
    App.state.dest = d;
  };

  App.showDestMarker = function () {
    const d = App.state.dest;
    if (!d) return;
    App.layers.dest.clearLayers();
    L.marker([d.lat, d.lng], { icon: pinIcon('#ff5d5d'), keyboard: false }).addTo(App.layers.dest);
  };

  let tileFails = 0;
  App.noteTileFailure = function () {
    tileFails++;
    if (tileFails === 4) App.setStatus('tiles', 'الخريطة من الذاكرة — مفيش إنترنت');
    clearTimeout(App._tileTimer);
    App._tileTimer = setTimeout(() => {
      tileFails = 0;
      App.setStatus('tiles', null);
    }, 12000);
  };

  App.onFix = function (here, kmh) {
    const hud = document.getElementById('speedHud');
    const show = App.state.speedOn && (kmh >= 1.5 || App.state.recording || App.state.navigating);
    hud.hidden = !show;
    if (show) {
      document.getElementById('spdVal').textContent = Math.round(kmh);
      document.getElementById('accLine').textContent =
        'دقة ±' + Math.round(here.acc || 0) + ' م';
    }
    if (App.state.recording) Trips.addPoint(here, kmh);
    if (App.state.navigating) Route.onFix(here);
  };

  function wire() {
    // search
    const input = document.getElementById('searchInput');
    input.addEventListener('input', (e) => Search.onInput(e.target.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
        if (input.value.trim().length > 1) Search.run(input.value.trim());
      }
    });
    document.getElementById('searchClear').addEventListener('click', () => {
      input.value = '';
      document.getElementById('searchClear').hidden = true;
      hideSheets();
    });

    // sheets
    document.getElementById('scrim').addEventListener('click', hideSheets);
    document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', hideSheets));

    // bottom bar
    document.querySelectorAll('#bottombar button').forEach((b) => {
      b.addEventListener('click', () => {
        const act = b.dataset.act;
        if (act === 'locate') {
          Geo.centerOnMe(16);
        } else if (act === 'route') {
          Route.open();
        } else if (act === 'record') {
          Trips.renderList();
          showSheet('sheetRecord');
        } else if (act === 'offline') {
          showSheet('sheetOffline');
          Offline.estimate();
        }
      });
    });

    document.getElementById('recenter').addEventListener('click', () => Geo.centerOnMe(16));
    document.getElementById('layersBtn').addEventListener('click', () => showSheet('sheetLayers'));

    // route sheet
    document.getElementById('routeGo').addEventListener('click', () => Route.calculate());
    document.querySelectorAll('#profileSeg button').forEach((b) =>
      b.addEventListener('click', () => Route.setProfile(b.dataset.profile))
    );
    document.getElementById('routeFrom').addEventListener('click', () => {
      Geo.centerOnMe(16);
      toast('بنستخدم موقعك الحالي كنقطة بداية');
    });
    document.getElementById('routeTo').addEventListener('click', () => {
      hideSheets();
      document.getElementById('searchInput').focus();
      toast('دوّر على المكان اللي رايح له');
    });

    // record
    document.getElementById('recBtn').addEventListener('click', () => {
      if (App.state.recording) Trips.stop();
      else Trips.start();
    });

    // layers
    document.getElementById('railToggle').addEventListener('change', (e) => Rail.toggle(e.target.checked));
    document.getElementById('darkToggle').addEventListener('change', (e) => {
      document.body.classList.toggle('darkmap', e.target.checked);
      store.set('darkmap', e.target.checked);
    });
    document.getElementById('speedToggle').addEventListener('change', (e) => {
      App.state.speedOn = e.target.checked;
      store.set('speedOn', e.target.checked);
      if (!e.target.checked) document.getElementById('speedHud').hidden = true;
    });
    document.getElementById('trailToggle').addEventListener('change', (e) => {
      App.state.trailOn = e.target.checked;
      store.set('trailOn', e.target.checked);
    });

    // station sheet
    document.getElementById('stShowLine').addEventListener('click', () => Rail.showLine());
    document.getElementById('stRouteHere').addEventListener('click', () => Rail.routeHere());

    // nav
    document.getElementById('navStop').addEventListener('click', () => Route.stopNav());

    // long press on the map = pick a destination
    let pressTimer = null;
    App.map.on('contextmenu', (e) => {
      Search.reverse(e.latlng).then((r) => {
        App.setDestination({ lat: e.latlng.lat, lng: e.latlng.lng, name: r.name });
        App.showDestMarker();
        toast('الوجهة: ' + r.name);
        Route.open(r.name);
      });
    });
    App.map.on('dragstart', () => {
      Geo.follow = false;
      clearTimeout(pressTimer);
    });

    // online / offline
    window.addEventListener('offline', () => App.setStatus('net', 'مفيش إنترنت — الخريطة من الذاكرة'));
    window.addEventListener('online', () => App.setStatus('net', null));
    if (!navigator.onLine) App.setStatus('net', 'مفيش إنترنت — الخريطة من الذاكرة');
  }

  function restore() {
    const speedOn = store.get('speedOn', true);
    const trailOn = store.get('trailOn', true);
    App.state.speedOn = speedOn;
    App.state.trailOn = trailOn;
    const dark = store.get('darkmap', true);
    document.body.classList.toggle('darkmap', dark);
    document.getElementById('darkToggle').checked = dark;
    document.getElementById('speedToggle').checked = speedOn;
    document.getElementById('trailToggle').checked = trailOn;
  }

  window.MasarBack = function () {
    if (openSheet) {
      hideSheets();
      return 'handled';
    }
    if (App.state.navigating) {
      Route.stopNav();
      return 'handled';
    }
    if (App.state.recording) {
      showSheet('sheetRecord');
      return 'handled';
    }
    return 'exit';
  };

  window.addEventListener('load', function () {
    initMap();
    App.layers.dest = L.layerGroup().addTo(App.map);
    wire();
    restore();
    Offline.init();
    Trips.renderList();
    Geo.start();

    const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
    if ('serviceWorker' in navigator && secure && location.host !== 'app.local') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  });
})();
