(function () {
  const COOLDOWN_MS = 1200;
  const HANDS_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/hands/";

  let hands = null;
  let video = null;
  let stream = null;
  let running = false;
  let busy = false;
  let starting = false;
  let lastGestureTime = 0;
  let badge = null;

  function setBadge(text) {
    if (!badge) {
      badge = document.createElement("div");
      badge.style.cssText =
        "position:fixed;right:12px;bottom:12px;z-index:9999;padding:6px 10px;" +
        "background:#14171f;color:#f4f6fb;font:12px Arial,sans-serif;" +
        "border-radius:6px;opacity:.85;pointer-events:none;";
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
      minTrackingConfidence: 0.6,
    });
    hands.onResults(onResults);
    return hands;
  }

  function trigger(action, label) {
    const now = Date.now();
    if (now - lastGestureTime < COOLDOWN_MS) return;
    lastGestureTime = now;
    setBadge("Gestos: " + label);
    window.dispatchEvent(
      new CustomEvent("bienpdf:gesture", { detail: { action } })
    );
  }

  function onResults(results) {
    const lm = results.multiHandLandmarks && results.multiHandLandmarks[0];
    if (!lm) return;
    const indexUp = lm[8].y < lm[6].y;
    const middleUp = lm[12].y < lm[10].y;
    const ringUp = lm[16].y < lm[14].y;
    const pinkyUp = lm[20].y < lm[18].y;

    if (indexUp && !middleUp && !ringUp && !pinkyUp) {
      trigger("next", "página siguiente");
    } else if (indexUp && middleUp && !ringUp && !pinkyUp) {
      trigger("prev", "página anterior");
    }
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
      setBadge("Gestos: iniciando cámara...");
      await ensureHands();
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: false,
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
      setBadge("Gestos activos (1 dedo = siguiente, 2 = anterior)");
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

  window.gestureController = { start, stop };
})();