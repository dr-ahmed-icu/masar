/* مسار — location tracking, speed, accuracy */
'use strict';

const Geo = {
  watchId: null,
  last: null,
  lastTs: 0,
  speed: 0,
  follow: true,
  denied: false,

  start() {
    if (!navigator.geolocation) {
      toast('المتصفح لا يدعم تحديد الموقع');
      return;
    }
    if (this.watchId != null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.onFix(p),
      (err) => this.onError(err),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 25000 }
    );
  },

  onError(err) {
    if (err && err.code === 1) {
      this.denied = true;
      App.setStatus('locDenied', 'صلاحية الموقع مقفولة — اسمح بالموقع للتطبيق');
    } else {
      App.setStatus('locErr', 'بنحاول نجيب موقعك…');
    }
  },

  onFix(pos) {
    const c = pos.coords;
    const now = Date.now();
    const here = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, t: now };
    App.setStatus('locDenied', null);
    App.setStatus('locErr', null);

    // speed: prefer the device value, else derive from the previous fix
    let kmh = 0;
    if (typeof c.speed === 'number' && !isNaN(c.speed) && c.speed >= 0) {
      kmh = c.speed * 3.6;
    } else if (this.last && now - this.lastTs > 400) {
      const d = haversine(this.last, here);
      const dt = (now - this.lastTs) / 1000;
      if (dt > 0 && d / dt < 90) kmh = (d / dt) * 3.6;
    }
    if (kmh < 1.2) kmh = 0;
    this.speed = kmh;
    this.last = here;
    this.lastTs = now;
    App.state.pos = here;
    App.state.heading = typeof c.heading === 'number' ? c.heading : null;

    this.draw(here);
    App.onFix(here, kmh);
  },

  draw(here) {
    const L_ = window.L;
    if (!this.dot) {
      const icon = L_.divIcon({
        className: 'me-wrap',
        html: '<div class="me-pulse"></div><div class="me-dot"></div>',
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      this.dot = L_.marker([here.lat, here.lng], { icon, zIndexOffset: 900, keyboard: false }).addTo(App.layers.marker);
      this.accCircle = L_.circle([here.lat, here.lng], {
        radius: here.acc || 20,
        color: '#2b8cff',
        weight: 1,
        opacity: 0.55,
        fillColor: '#2b8cff',
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(App.layers.marker);
    } else {
      this.dot.setLatLng([here.lat, here.lng]);
      this.accCircle.setLatLng([here.lat, here.lng]);
      this.accCircle.setRadius(Math.max(8, here.acc || 20));
    }
    if (this.follow && !App.state.navigating) {
      if (!this.firstFix) {
        this.firstFix = true;
        App.map.setView([here.lat, here.lng], 16, { animate: false });
      } else {
        App.map.panTo([here.lat, here.lng], { animate: true, duration: 0.4 });
      }
    }
  },

  centerOnMe(zoom) {
    if (!App.state.pos) {
      toast('لسه بنجيب موقعك…');
      this.start();
      return;
    }
    this.follow = true;
    App.map.setView([App.state.pos.lat, App.state.pos.lng], zoom || Math.max(App.map.getZoom(), 16), { animate: true });
  },
};
