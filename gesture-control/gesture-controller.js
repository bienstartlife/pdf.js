const videoEl = document.getElementById("inputVideo");
const canvasEl = document.getElementById("outputCanvas");
const ctx = canvasEl.getContext("2d");
const toggleBtn = document.getElementById("toggleCameraBtn");
const cameraStateEl = document.getElementById("cameraState");
const logEl = document.getElementById("gestureLog");
const debugEl = document.getElementById("debugLine");
const zoomEl = document.getElementById("zoomLevel");
const swipeSensEl = document.getElementById("swipeSens");
const zoomSensEl = document.getElementById("zoomSens");
const swipeSensVal = document.getElementById("swipeSensVal");
const zoomSensVal = document.getElementById("zoomSensVal");

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 4.0;
const ZOOM_STEP = 0.04;
let zoomLevel = 1;

const LABELS = {
  next: "Desplazamiento a la derecha -> Página siguiente",
  prev: "Desplazamiento a la izquierda -> Página anterior",
  zoomIn: "Mano abierta -> Zoom +",
  zoomOut: "Mano acercada -> Zoom -"
};

let isCameraRunning = false;
const engine = window.HandGestureEngine.create({});

function updateZoomLabel() {
  zoomEl.textContent = "Zoom simulado: " + Math.round(zoomLevel * 100) + "%";
}

function handleGesture(ev) {
  logEl.textContent = "Gesto detectado: " + LABELS[ev.action];

  if (ev.action === "zoomIn" || ev.action === "zoomOut") {
    const steps = ev.action === "zoomIn" ? (ev.amount || 1) : -(ev.amount || 1);
    zoomLevel = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomLevel * Math.pow(1 + ZOOM_STEP, steps)));
    updateZoomLabel();
  }

  window.dispatchEvent(new CustomEvent("bienpdf:gesture", { detail: ev }));
}

swipeSensEl.addEventListener("input", () => {
  engine.config.swipeSensitivity = parseFloat(swipeSensEl.value);
  swipeSensVal.textContent = swipeSensEl.value;
});
zoomSensEl.addEventListener("input", () => {
  engine.config.zoomSensitivity = parseFloat(zoomSensEl.value);
  zoomSensVal.textContent = zoomSensEl.value;
});
updateZoomLabel();

const hands = new Hands({
  locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
});

hands.setOptions({
  maxNumHands: 1,
  modelComplexity: 1,
  minDetectionConfidence: 0.7,
  minTrackingConfidence: 0.6
});

hands.onResults((results) => {
  canvasEl.width = videoEl.videoWidth || 640;
  canvasEl.height = videoEl.videoHeight || 480;

  ctx.save();
  ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);

  const landmarks =
    results.multiHandLandmarks && results.multiHandLandmarks.length > 0
      ? results.multiHandLandmarks[0]
      : null;

  if (landmarks) {
    if (window.drawConnectors && window.HAND_CONNECTIONS) {
      window.drawConnectors(ctx, landmarks, window.HAND_CONNECTIONS, {
        color: "#38bdf8",
        lineWidth: 2
      });
    }
    if (window.drawLandmarks) {
      window.drawLandmarks(ctx, landmarks, {
        color: "#facc15",
        lineWidth: 1,
        radius: 3
      });
    }
  }

  const asp = canvasEl.width / canvasEl.height;
  engine.process(landmarks, performance.now(), asp).forEach(handleGesture);

  const d = engine.getDebug();
  if (landmarks && d && d.fingers !== undefined) {
    debugEl.textContent =
      "dedos " + d.fingers +
      " | apertura " + d.spread.toFixed(2) +
      " | cercanía " + d.ratio.toFixed(2) +
      " | movimiento " + d.motion.toFixed(2) +
      " | modo " + d.mode;
  } else if (!landmarks) {
    debugEl.textContent = "Sin mano detectada";
  }

  ctx.restore();
});

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    cameraStateEl.textContent = "Este navegador no soporta acceso a cámara";
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480 },
      audio: false
    });
    videoEl.srcObject = stream;
    await videoEl.play();

    engine.reset();
    isCameraRunning = true;
    toggleBtn.textContent = "Detener cámara";
    cameraStateEl.textContent = "Cámara activa";

    const processFrame = async () => {
      if (!isCameraRunning) return;
      if (videoEl.readyState >= 2) {
        await hands.send({ image: videoEl });
      }
      requestAnimationFrame(processFrame);
    };

    requestAnimationFrame(processFrame);
  } catch (err) {
    cameraStateEl.textContent = "Permiso denegado o cámara no disponible";
    logEl.textContent = `Error de cámara: ${err.message}`;
  }
}

function stopCamera() {
  isCameraRunning = false;
  engine.reset();
  if (videoEl.srcObject) {
    videoEl.srcObject.getTracks().forEach((track) => track.stop());
    videoEl.srcObject = null;
  }
  ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  toggleBtn.textContent = "Activar cámara";
  cameraStateEl.textContent = "Cámara apagada";
}

toggleBtn.addEventListener("click", () => {
  if (isCameraRunning) {
    stopCamera();
  } else {
    startCamera();
  }
});