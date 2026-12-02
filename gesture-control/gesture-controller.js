const videoEl = document.getElementById("inputVideo");
const canvasEl = document.getElementById("outputCanvas");
const ctx = canvasEl.getContext("2d");
const toggleBtn = document.getElementById("toggleCameraBtn");
const cameraStateEl = document.getElementById("cameraState");
const logEl = document.getElementById("gestureLog");

const COOLDOWN_MS = 1200;
let lastGestureTime = 0;
let cameraInstance = null;
let isCameraRunning = false;

function countExtendedFingers(landmarks) {
  // Puntas: índice (8), medio (12), anular (16), meñique (20)
  // Articulaciones PIP: índice (6), medio (10), anular (14), meñique (18)
  const indexUp = landmarks[8].y < landmarks[6].y;
  const middleUp = landmarks[12].y < landmarks[10].y;
  const ringUp = landmarks[16].y < landmarks[14].y;
  const pinkyUp = landmarks[20].y < landmarks[18].y;

  return {
    indexUp,
    middleUp,
    ringUp,
    pinkyUp,
    total: [indexUp, middleUp, ringUp, pinkyUp].filter(Boolean).length
  };
}

function triggerGestureAction(action, message) {
  const now = Date.now();
  if (now - lastGestureTime < COOLDOWN_MS) return;

  lastGestureTime = now;
  logEl.textContent = message;

  window.dispatchEvent(
    new CustomEvent("bienpdf:gesture", {
      detail: { action }
    })
  );
}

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

  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    const landmarks = results.multiHandLandmarks[0];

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

    const fingers = countExtendedFingers(landmarks);

    if (fingers.indexUp && !fingers.middleUp && !fingers.ringUp && !fingers.pinkyUp) {
      triggerGestureAction("next", "Gesto detectado: 1 dedo (índice) -> Página siguiente");
    } else if (fingers.indexUp && fingers.middleUp && !fingers.ringUp && !fingers.pinkyUp) {
      triggerGestureAction("prev", "Gesto detectado: 2 dedos (índice + medio) -> Página anterior");
    }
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