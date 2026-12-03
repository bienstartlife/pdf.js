(function () {
  const HANDS_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/hands/";
  const SHOW_DEBUG = false; // true = muestra dedos/apertura/cercania en el cuadro de abajo
  const USER_CONFIG = {
    swipeSensitivity: 1.0,
    zoomSensitivity: 1.0,
    invertX: false
  };
  const IDLE_TEXT = "Gestos activos (desliza = pagina, abre la mano = zoom +, acerca = zoom -)";
  const LABELS = {
    next: "página siguiente",
    prev: "página anterior",
    zoomIn: "zoom +",
    zoomOut: "zoom -"
  };

  let hands = null;
  let engine = null;
  let video = null;
  let stream = null;
  let running = false;
  let busy = false;
  let starting = false;
  let badge = null;
  let idleTimer = null;

  function setBadge(text) {
    if (!badge) {
      badge = document.createElement("div");
      badge.style.cssText =
        "position:fixed;right:12px;bottom:12px;z-index:9999;padding:6px 10px;" +
        "background:#14171f;color:#f4f6fb;font:12px Arial,sans-serif;" +
        "border-radius:6px;opacity:.85;pointer-events:none;max-width:420px;";
      document.body.appendChild(badge);
    }
    badge.textContent = text;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.crossOrigin = "anonymous";
      s.onload = resolve;
      s.onerror = () => reject(new Error("No se pudo cargar " + src));
      document.head.appendChild(s);
    });
  }

  async function ensureHands() {
    if (hands) return hands;
    if (!window.Hands) await loadScript(HANDS_URL + "hands.js");
    hands = new window.Hands({ locateFile: (f) => HANDS_URL + f });
    hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      minDetectionConfidence: 0.7,
      minTrackingConfidence: 0.6
    });
    hands.onResults(onResults);
    return hands;
  }

  function emit(ev) {
    window.dispatchEvent(new CustomEvent("bienpdf:gesture", { detail: ev }));
    if (!SHOW_DEBUG) {
      setBadge("Gestos: " + LABELS[ev.action]);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { if (running) setBadge(IDLE_TEXT); }, 900);
    }
  }

  function showDebug() {
    const d = engine.getDebug();
    if (!d || d.fingers === undefined) return;
    setBadge(
      "dedos " + d.fingers +
      " | apertura " + d.spread.toFixed(2) +
      " | cercania " + d.ratio.toFixed(2) +
      " | mov " + d.motion.toFixed(2) +
      " | " + d.mode
    );
  }

  function onResults(results) {
    if (!engine || !video) return;
    const lm = (results.multiHandLandmarks && results.multiHandLandmarks[0]) || null;
    const asp = video.videoWidth && video.videoHeight
      ? video.videoWidth / video.videoHeight
      : 4 / 3;
    engine.process(lm, performance.now(), asp).forEach(emit);
    if (SHOW_DEBUG) showDebug();
  }

  async function loop() {
    if (!running) return;
    if (!busy && video && video.readyState >= 2) {
      busy = true;
      try {
        await hands.send({ image: video });
      } catch (e) {
        console.error("Gestos:", e);
      }
      busy = false;
    }
    requestAnimationFrame(loop);
  }

  async function start() {
    if (running || starting) return;
    starting = true;
    try {
      if (!window.HandGestureEngine) {
        throw new Error("Falta cargar gesture-engine.js antes de gesture-viewer.js");
      }
      setBadge("Gestos: iniciando cámara...");
      if (!engine) engine = window.HandGestureEngine.create(USER_CONFIG);
      engine.reset();
      await ensureHands();
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: false
      });
      video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.style.cssText =
        "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;";
      document.body.appendChild(video);
      video.srcObject = stream;
      await video.play();
      running = true;
      setBadge(IDLE_TEXT);
      loop();
    } catch (err) {
      console.error("Gestos: no se pudo iniciar", err);
      setBadge("Gestos: error de cámara");
    } finally {
      starting = false;
    }
  }

  function stop() {
    running = false;
    if (engine) engine.reset();
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (video) {
      video.remove();
      video = null;
    }
    setBadge("Gestos en pausa");
  }

  // Ejemplo en la consola: gestureController.setConfig({ swipeSensitivity: 1.4 })
  function setConfig(cfg) {
    Object.assign(USER_CONFIG, cfg);
    if (engine) Object.assign(engine.config, cfg);
  }

  window.gestureController = { start, stop, setConfig };
})();