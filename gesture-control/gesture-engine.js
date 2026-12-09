(function (global) {
  "use strict";

  // ===== CONFIGURACION (todo ajustable) =====
  const DEFAULTS = {
    // Sensibilidades generales (1.0 = normal, 0.5 = menos sensible, 2.0 = mas)
    swipeSensitivity: 1.0,
    zoomSensitivity: 1.0,
    invertX: false,            // true si tu camara invierte la direccion

    // Estabilidad
    smoothing: 0.45,           // 0..1 (menor = mas suave)
    minStableFrames: 6,        // frames con mano antes de reconocer algo
    handLostMs: 400,           // sin mano este tiempo => reinicia

    // Mano completa (se usa para el zoom)
    minFingersForHand: 3,      // dedos extendidos para contar como mano abierta

    // Desplazamiento horizontal con DOS DEDOS (indice + medio)
    swipeDistance: 0.20,       // fraccion del ancho del cuadro
    swipeWindowMs: 450,
    swipeMinSpeed: 0.45,       // ancho/seg
    swipeMaxVerticalRatio: 0.55,
    swipeMaxSizeChange: 0.15,  // la palma no debe cambiar de tamano
    swipeCooldownMs: 1000,

    // Zoom
    zoomIntervalMs: 130,       // tiempo entre pasos de zoom
    zoomLockAfterSwipeMs: 900, // sin zoom justo despues de un swipe
    zoomLockAfterZoomOutMs: 600,
    zoomMaxMotion: 0.30,       // la mano debe estar casi quieta para zoom +
    spreadOn: 1.75,            // apertura de dedos para activar zoom +
    spreadHysteresis: 0.30,
    openHoldMs: 450,           // mano abierta sostenida antes del zoom +
    approachOnDelta: 0.30,     // +30% de tamano => acercaste la mano
    approachOffDelta: 0.15,
    approachHoldMs: 200,
    baselineRate: 0.02
  };

  function dist(a, b, asp) {
    return Math.hypot((a.x - b.x) * asp, a.y - b.y);
  }

  function readFeatures(lm, asp) {
    let cx = 0, cy = 0;
    [0, 5, 9, 13, 17].forEach((i) => { cx += lm[i].x; cy += lm[i].y; });
    cx /= 5; cy /= 5;                       // centro de la palma

    const size = dist(lm[0], lm[9], asp);   // muneca -> base del dedo medio
    const width = dist(lm[5], lm[17], asp); // ancho de la palma

    let fingers = 0;                        // dedos extendidos (sin pulgar)
    const ext = [];                         // indice, medio, anular, menique
    [[8, 6], [12, 10], [16, 14], [20, 18]].forEach(([tip, pip]) => {
      const up = dist(lm[tip], lm[0], asp) > dist(lm[pip], lm[0], asp) * 1.1;
      ext.push(up);
      if (up) fingers++;
    });

    // Gesto de dos dedos: indice y medio arriba, anular y menique cerrados
    const twoFingers = ext[0] && ext[1] && !ext[2] && !ext[3];

    const spread = width > 0 ? dist(lm[8], lm[20], asp) / width : 0;
    return { cx, cy, size, fingers, spread, twoFingers };
  }

  function create(userConfig) {
    const cfg = Object.assign({}, DEFAULTS, userConfig || {});

    let st = null;
    let dbg = {};

    function reset() {
      st = {
        frames: 0, lastSeen: 0, sm: null, hist: [], baseline: null,
        lastSwipe: -1e9, lastZoomOut: -1e9, mode: "idle",
        spreadOpen: false, openSince: 0, approachSince: 0, lastTick: 0
      };
      dbg = {};
    }
    reset();

    function oldestWithin(now, ms) {
      for (let i = 0; i < st.hist.length; i++) {
        if (now - st.hist[i].t <= ms) return st.hist[i];
      }
      return null;
    }

    // lm: 21 puntos de MediaPipe (o null si no hay mano). Devuelve una lista de eventos:
    // { action: "next" | "prev" | "zoomIn" | "zoomOut", amount? }
    function process(lm, now, aspect) {
      const asp = aspect || 4 / 3;
      const events = [];

      if (!lm) {
        if (st.lastSeen && now - st.lastSeen > cfg.handLostMs) reset();
        return events;
      }
      st.lastSeen = now;

      const f = readFeatures(lm, asp);
      const x = cfg.invertX ? f.cx : 1 - f.cx; // espejo: mover a TU derecha => x sube

      if (!st.sm) {
        st.sm = { x, y: f.cy, size: f.size, spread: f.spread };
      } else {
        const a = cfg.smoothing;
        st.sm.x += a * (x - st.sm.x);
        st.sm.y += a * (f.cy - st.sm.y);
        st.sm.size += a * (f.size - st.sm.size);
        st.sm.spread += a * (f.spread - st.sm.spread);
      }
      const s = st.sm;

      st.hist.push({ t: now, x: s.x, y: s.y, size: s.size });
      while (st.hist.length > 1 && now - st.hist[0].t > cfg.swipeWindowMs) st.hist.shift();

      st.frames++;
      if (st.frames < cfg.minStableFrames) return events;
      if (st.baseline === null) st.baseline = s.size;

      const handOpen = f.fingers >= cfg.minFingersForHand;
      const ratio = s.size / st.baseline;

      const zs = cfg.zoomSensitivity;
      const approachOn = 1 + cfg.approachOnDelta / zs;
      const approachOff = 1 + cfg.approachOffDelta / zs;
      const spreadOn = cfg.spreadOn - (zs - 1) * 0.5;
      const spreadOff = spreadOn - cfg.spreadHysteresis;

      // Movimiento y crecimiento recientes (ultimos 300 ms)
      let motion = 0, growth = 0;
      const ref = oldestWithin(now, 300);
      if (ref) {
        const d = (now - ref.t) / 1000;
        if (d >= 0.08) {
          motion = Math.hypot((s.x - ref.x) * asp, s.y - ref.y) / d;
          growth = s.size / ref.size - 1;
        }
      }

      // ---------- 1) Desplazamiento horizontal con DOS DEDOS (prioridad) ----------
      // dos dedos a tu derecha => "next"; dos dedos a tu izquierda => "prev"
      const first = st.hist[0];
      const dt = (now - first.t) / 1000;
      if (f.twoFingers && (!global.__lt || now - global.__lt > 100)) {
  global.__lt = now;
  console.log("2D", {
    dx: +(s.x - first.x).toFixed(3),
    need: cfg.swipeDistance / cfg.swipeSensitivity,
    vel: +(Math.abs(s.x - first.x) / dt).toFixed(2),
    dy: +(s.y - first.y).toFixed(3),
    cooldownOk: now - st.lastSwipe >= cfg.swipeCooldownMs,
    mode: st.mode
  });
}
      if (f.twoFingers && dt >= 0.12 && st.mode !== "zoomOut" &&
          now - st.lastSwipe >= cfg.swipeCooldownMs) {
        const dx = s.x - first.x;
        const dy = s.y - first.y;
        const need = cfg.swipeDistance / cfg.swipeSensitivity;
        const minSpeed = cfg.swipeMinSpeed / cfg.swipeSensitivity;
        if (
          Math.abs(dx) >= need &&
          (Math.abs(dx) / dt >= minSpeed * 0.65 || Math.abs(dx) >= need * 1.2) &&
          Math.abs(dy) <= cfg.swipeMaxVerticalRatio * Math.abs(dx) &&
          Math.abs(s.size / first.size - 1) <= Math.max(cfg.swipeMaxSizeDelta || 0.45, 0.45)
        ) {
          events.push({ action: dx > 0 ? "next" : "prev" });
          st.lastSwipe = now;
          st.hist = [{ t: now, x: s.x, y: s.y, size: s.size }];
          st.mode = "idle";
          st.spreadOpen = false;
          st.openSince = 0;
          st.approachSince = 0;
          dbg = { fingers: f.fingers, twoFingers: f.twoFingers, spread: s.spread, ratio, dx };
          return events;
        }
      }

      const locked = now - st.lastSwipe < cfg.zoomLockAfterSwipeMs;

      // ---------- 2) La referencia de tamano se adapta solo si la mano esta estable ----------
      if (st.mode !== "zoomOut" && ratio < approachOff && Math.abs(growth) < 0.05) {
        st.baseline += cfg.baselineRate * (s.size - st.baseline);
      }

      // ---------- 3) Zoom - (acercar la mano) ----------
      if (st.mode === "zoomOut") {
        if (ratio < approachOff || !handOpen) {
          st.mode = "idle";
          st.lastZoomOut = now;
          st.approachSince = 0;
        }
      } else if (!locked && handOpen && ratio >= approachOn) {
        if (!st.approachSince) st.approachSince = now;
        if (now - st.approachSince >= cfg.approachHoldMs) {
          st.mode = "zoomOut";
          st.lastTick = 0;
          st.openSince = 0;
          st.spreadOpen = false;
        }
      } else {
        st.approachSince = 0;
      }

      if (st.mode === "zoomOut" && now - st.lastTick >= cfg.zoomIntervalMs) {
        const amount = Math.min(2.5, Math.max(1, (ratio - 1) / (approachOn - 1)));
        events.push({ action: "zoomOut", amount });
        st.lastTick = now;
      }

      // ---------- 4) Zoom + (mano abierta y dedos separados, quieta) ----------
      if (st.mode !== "zoomOut") {
        if (f.fingers === 4) {
          if (!st.spreadOpen && s.spread >= spreadOn) st.spreadOpen = true;
          else if (st.spreadOpen && s.spread < spreadOff) st.spreadOpen = false;
        } else {
          st.spreadOpen = false;
        }

        const canZoomIn = st.spreadOpen && !locked &&
          motion <= cfg.zoomMaxMotion && ratio < approachOn &&
          now - st.lastZoomOut > cfg.zoomLockAfterZoomOutMs;

        if (canZoomIn) {
          if (!st.openSince) st.openSince = now;
          if (now - st.openSince >= cfg.openHoldMs) {
            st.mode = "zoomIn";
            if (now - st.lastTick >= cfg.zoomIntervalMs) {
              events.push({ action: "zoomIn", amount: 1 });
              st.lastTick = now;
            }
          }
        } else {
          if (st.mode === "zoomIn") st.mode = "idle";
          st.openSince = 0;
        }
      }

      dbg = { fingers: f.fingers, twoFingers: f.twoFingers, spread: s.spread, ratio, motion, mode: st.mode };
      return events;
    }

    return { process, reset, config: cfg, getDebug: () => dbg };
  }

  global.HandGestureEngine = { create, DEFAULTS };
})(window);