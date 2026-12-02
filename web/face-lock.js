(function () {
  // ===== Configuración =====
  const MODELS_PATH = "models";
  const THRESHOLD = 0.5;
  const CHECK_INTERVAL_MS = 700;
  const USERS_KEY = "faceLockUsers";
  const OLD_KEY = "faceLockDescriptor";

  const LIVENESS_ENABLED = true;
  const CHALLENGE_TIMEOUT_MS = 8000;
  const EAR_CLOSED = 0.2;
  const EAR_OPEN = 0.25;
  const MOUTH_OPEN_RATIO = 0.35;
  const TURN_RATIO_DELTA = 0.35;

  // ===== Interfaz: overlay =====
  const overlay = document.createElement("div");
  overlay.id = "faceLockOverlay";
  overlay.innerHTML = `
    <h2 id="faceLockTitle">ApexPDF</h2>
    <video id="faceLockVideo" autoplay muted playsinline></video>
    <div id="faceLockStatus">Cargando modelos...</div>
    <input id="faceLockName" type="text" placeholder="Nombre de la persona"
      style="margin-top:12px;padding:8px;display:none;width:240px;" />
    <div style="margin-top:16px;display:flex;gap:12px;">
      <button id="faceLockRegister" style="padding:8px 16px;display:none;">Registrar rostro</button>
      <button id="faceLockCancel" style="padding:8px 16px;display:none;">Cancelar</button>
    </div>
  `;
  document.body.appendChild(overlay);

  // ===== Interfaz: panel flotante =====
  const panel = document.createElement("div");
  panel.style.cssText =
    "position:fixed;left:12px;bottom:12px;z-index:1000;display:flex;gap:8px;" +
    "align-items:center;background:#222;color:#fff;padding:8px 12px;" +
    "border-radius:10px;font:13px sans-serif;box-shadow:0 2px 8px #0006;";
  panel.innerHTML = `
    <span id="flUser">Sesión: -</span>
    <button id="flOpen">Abrir otro PDF</button>
    <button id="flAdd">Agregar persona</button>
    <button id="flLock">Bloquear</button>
    <button id="flClear">Borrar usuarios</button>
    <input id="flFile" type="file" accept="application/pdf" style="display:none;" />
  `;
  document.body.appendChild(panel);

  const video = document.getElementById("faceLockVideo");
  const status = document.getElementById("faceLockStatus");
  const title = document.getElementById("faceLockTitle");
  const nameInput = document.getElementById("faceLockName");
  const btnRegister = document.getElementById("faceLockRegister");
  const btnCancel = document.getElementById("faceLockCancel");
  const flUser = document.getElementById("flUser");
  const flFile = document.getElementById("flFile");

  let users = []; // [{ name, descriptor: Float32Array }]
  let matchedUser = null;
  let timer = null;
  let pendingOpens = []; // aperturas de PDF esperando verificación

  // ===== Almacenamiento =====
  function loadUsers() {
    const saved = localStorage.getItem(USERS_KEY);
    if (saved) {
      return JSON.parse(saved).map((u) => ({
        name: u.name,
        descriptor: new Float32Array(u.descriptor),
      }));
    }
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      const list = [
        { name: "Usuario 1", descriptor: new Float32Array(JSON.parse(old)) },
      ];
      saveUsers(list);
      localStorage.removeItem(OLD_KEY);
      return list;
    }
    return [];
  }

  function saveUsers(list) {
    localStorage.setItem(
      USERS_KEY,
      JSON.stringify(
        list.map((u) => ({ name: u.name, descriptor: Array.from(u.descriptor) }))
      )
    );
  }

  // ===== Cámara =====
  async function startCamera() {
    if (video.srcObject) return;
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    video.srcObject = stream;
    await video.play();
  }

  function stopCamera() {
    const stream = video.srcObject;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }

  // ===== Detección y comparación =====
  async function detectFace() {
    return faceapi
      .detectSingleFace(
        video,
        new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 })
      )
      .withFaceLandmarks()
      .withFaceDescriptor();
  }

  function findBestMatch(descriptor) {
    let best = null;
    for (const u of users) {
      const d = faceapi.euclideanDistance(u.descriptor, descriptor);
      if (!best || d < best.distance) best = { user: u, distance: d };
    }
    return best;
  }

  function lock() {
    clearInterval(timer);
    overlay.classList.remove("hidden");
  }

  function unlock() {
    clearInterval(timer);
    stopCamera();
    flUser.textContent = "Sesión: " + (matchedUser ? matchedUser.name : "-");
    overlay.classList.add("hidden");
    // Liberar las aperturas de PDF que esperaban la verificación
    const waiting = pendingOpens;
    pendingOpens = [];
    waiting.forEach((resolve) => resolve());
  }

  async function beginVerification() {
    lock();
    status.textContent = "Verificando rostro...";
    await startCamera();
    startRecognition();
  }

  // ===== Bloqueo de apertura de PDF =====
  function requireVerification() {
    return new Promise((resolve) => {
      pendingOpens.push(resolve);
      // Si el overlay ya está visible (carga inicial u otra verificación),
      // se reutiliza; si no, se inicia una nueva.
      if (overlay.classList.contains("hidden")) beginVerification();
    });
  }

  function gateOpen(app) {
    if (!app || app.__faceLockGated || typeof app.open !== "function") return;
    const originalOpen = app.open.bind(app);
    app.open = async function (args) {
      await requireVerification();
      return originalOpen(args);
    };
    app.__faceLockGated = true;
  }

  // pdf.js define window.PDFViewerApplication después de este script,
  // así que se intercepta en el momento en que se asigne.
  let appRef = window.PDFViewerApplication;
  if (appRef) {
    gateOpen(appRef);
  } else {
    Object.defineProperty(window, "PDFViewerApplication", {
      configurable: true,
      get() {
        return appRef;
      },
      set(value) {
        appRef = value;
        gateOpen(value);
      },
    });
  }

  // ===== Métricas de liveness =====
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function eyeAspectRatio(eye) {
    const v1 = dist(eye[1], eye[5]);
    const v2 = dist(eye[2], eye[4]);
    const h = dist(eye[0], eye[3]);
    return (v1 + v2) / (2 * h);
  }

  function getEAR(lm) {
    return (
      (eyeAspectRatio(lm.getLeftEye()) + eyeAspectRatio(lm.getRightEye())) / 2
    );
  }

  function getMouthOpenRatio(lm) {
    const p = lm.positions;
    return dist(p[62], p[66]) / dist(p[60], p[64]);
  }

  function getHeadTurn(lm) {
    const p = lm.positions;
    const left = dist(p[0], p[30]);
    const right = dist(p[16], p[30]);
    return left / (left + right);
  }

  const CHALLENGES = [
    {
      text: "Parpadea una vez",
      create() {
        let sawClosed = false;
        return (lm) => {
          const ear = getEAR(lm);
          if (ear < EAR_CLOSED) sawClosed = true;
          return sawClosed && ear > EAR_OPEN;
        };
      },
    },
    {
      text: "Abre la boca",
      create() {
        return (lm) => getMouthOpenRatio(lm) > MOUTH_OPEN_RATIO;
      },
    },
    {
      text: "Gira la cabeza a un lado",
      create() {
        return (lm) =>
          Math.abs(getHeadTurn(lm) - 0.5) > TURN_RATIO_DELTA * 0.5;
      },
    },
  ];

  function startLiveness() {
    clearInterval(timer);
    const challenge = CHALLENGES[Math.floor(Math.random() * CHALLENGES.length)];
    const check = challenge.create();
    const startTime = Date.now();
    status.textContent = `Hola ${matchedUser.name}. Verificación de vida: ${challenge.text}`;

    timer = setInterval(async () => {
      if (Date.now() - startTime > CHALLENGE_TIMEOUT_MS) {
        status.textContent = "Tiempo agotado. Reiniciando verificación...";
        startRecognition();
        return;
      }
      const result = await detectFace();
      if (!result) {
        status.textContent = `${challenge.text} (no se detecta rostro)`;
        return;
      }
      const d = faceapi.euclideanDistance(
        matchedUser.descriptor,
        result.descriptor
      );
      if (d >= THRESHOLD) {
        status.textContent = "El rostro cambió. Reiniciando verificación...";
        startRecognition();
        return;
      }
      if (check(result.landmarks)) {
        status.textContent = `Acceso concedido: ${matchedUser.name}`;
        clearInterval(timer);
        setTimeout(unlock, 400);
      }
    }, 150);
  }

  // ===== Reconocimiento =====
  function startRecognition() {
    clearInterval(timer);
    matchedUser = null;
  title.textContent = "ApexPDF";                 // en startRecognition
    nameInput.style.display = "none";
    btnRegister.style.display = "none";
    btnCancel.style.display = "none";

    timer = setInterval(async () => {
      const result = await detectFace();
      if (!result) {
        status.textContent = "No se detecta ningún rostro";
        return;
      }
      const best = findBestMatch(result.descriptor);
      console.log(
        "Mejor coincidencia:",
        best.user.name,
        "distancia:",
        best.distance.toFixed(3)
      );
      if (best.distance < THRESHOLD) {
        matchedUser = best.user;
        if (LIVENESS_ENABLED) {
          startLiveness();
        } else {
          status.textContent = `Acceso concedido: ${matchedUser.name}`;
          clearInterval(timer);
          setTimeout(unlock, 400);
        }
      } else {
        status.textContent = `Rostro no reconocido (distancia ${best.distance.toFixed(3)})`;
      }
    }, CHECK_INTERVAL_MS);
  }

  // ===== Registro =====
  function showRegisterMode(canCancel) {
    clearInterval(timer);
    title.textContent = canCancel ? "Agregar persona" : "Registro de rostro";   // este déjalo igual
    status.textContent = "Escribe el nombre, mira a la cámara y pulsa el botón.";
    nameInput.value = "";
    nameInput.style.display = "inline-block";
    btnRegister.style.display = "inline-block";
    btnCancel.style.display = canCancel ? "inline-block" : "none";
  }

  async function register() {
    const name = nameInput.value.trim();
    if (!name) {
      status.textContent = "Escribe un nombre primero.";
      return;
    }
    if (users.some((u) => u.name.toLowerCase() === name.toLowerCase())) {
      status.textContent = "Ya existe una persona con ese nombre.";
      return;
    }

    btnRegister.disabled = true;
    status.textContent = "Mira a la cámara... capturando";
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const result = await detectFace();
      if (!result) {
        status.textContent = "No se detecta rostro. Intenta de nuevo.";
        btnRegister.disabled = false;
        return;
      }
      samples.push(result.descriptor);
      status.textContent = `Capturando muestra ${i + 1}/5...`;
      await new Promise((r) => setTimeout(r, 400));
    }

    const avg = new Float32Array(128);
    samples.forEach((d) =>
      d.forEach((v, idx) => (avg[idx] += v / samples.length))
    );

    if (users.length) {
      const best = findBestMatch(avg);
      if (best.distance < THRESHOLD) {
        status.textContent = `Este rostro ya está registrado como "${best.user.name}".`;
        btnRegister.disabled = false;
        return;
      }
    }

    users.push({ name, descriptor: avg });
    saveUsers(users);
    btnRegister.disabled = false;
    status.textContent = `${name} registrado. Verificando...`;
    startRecognition();
  }

  // ===== Eventos del overlay =====
  btnRegister.addEventListener("click", register);
  btnCancel.addEventListener("click", () => {
    // Cancelar no desbloquea: vuelve a pedir verificación
    beginVerification();
  });

  // ===== Eventos del panel =====
  document.getElementById("flOpen").addEventListener("click", () => flFile.click());

  flFile.addEventListener("change", async () => {
    const file = flFile.files[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      // open() está interceptado: pedirá verificación antes de abrir
      await window.PDFViewerApplication.open({
        data: new Uint8Array(buf),
        filename: file.name,
      });
    } catch (err) {
      console.error(err);
      alert("No se pudo abrir el PDF: " + err.message);
    }
    flFile.value = "";
  });

  document.getElementById("flAdd").addEventListener("click", async () => {
    lock();
    await startCamera();
    showRegisterMode(true);
  });

  document.getElementById("flLock").addEventListener("click", beginVerification);

  document.getElementById("flClear").addEventListener("click", async () => {
    if (!confirm("¿Borrar todos los usuarios registrados?")) return;
    users = [];
    localStorage.removeItem(USERS_KEY);
    lock();
    await startCamera();
    showRegisterMode(false);
  });



// ===== Endurecer el bloqueo =====
const isLocked = () => !overlay.classList.contains("hidden");
let wantFullscreen = false;

// 1. Pide confirmación si intentan cerrar o recargar estando bloqueado
//    (es solo un aviso, el usuario puede ignorarlo)
window.addEventListener("beforeunload", (e) => {
  if (isLocked()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// 2. Si cambian de pestaña o minimizan, se re-bloquea al instante
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !isLocked()) beginVerification();
});

// 3. Pantalla completa (el navegador exige un clic para activarla)
function enterFullscreen() {
  wantFullscreen = true;
  document.documentElement.requestFullscreen?.().catch(console.error);
}

// Si salen de pantalla completa (Esc), se re-bloquea
document.addEventListener("fullscreenchange", () => {
  if (wantFullscreen && !document.fullscreenElement && !isLocked()) {
    beginVerification();
  }
});

// Botón extra en el panel
const btnFs = document.createElement("button");
btnFs.textContent = "Pantalla completa";
btnFs.addEventListener("click", enterFullscreen);
panel.appendChild(btnFs);

// Cualquier clic sobre el overlay también activa pantalla completa
overlay.addEventListener("click", () => {
  if (!document.fullscreenElement) enterFullscreen();
});



// ===== Biblioteca de documentos (IndexedDB) =====
const LIB_DB = "faceLockLibraryDB";
const LIB_STORE = "docs";

function libOpenDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LIB_DB, 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore(LIB_STORE, { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function libTx(mode, fn) {
  const db = await libOpenDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(LIB_STORE, mode);
    const request = fn(tx.objectStore(LIB_STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
  });
}

const libList = () => libTx("readonly", (s) => s.getAll());
const libAdd = (doc) => libTx("readwrite", (s) => s.add(doc));
const libGet = (id) => libTx("readonly", (s) => s.get(id));
const libDelete = (id) => libTx("readwrite", (s) => s.delete(id));

// Interfaz de la biblioteca
const libModal = document.createElement("div");
libModal.id = "libModal";
libModal.style.cssText =
  "position:fixed;inset:0;z-index:2000;background:#000a;display:none;" +
  "align-items:center;justify-content:center;font:14px sans-serif;";
libModal.innerHTML = `
  <div style="background:#fff;color:#111;border-radius:12px;padding:20px;
              width:640px;max-width:92vw;max-height:80vh;overflow:auto;">
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <h2 style="margin:0;">Biblioteca de documentos</h2>
      <button id="libClose">Cerrar</button>
    </div>
    <div style="margin:12px 0;">
      <button id="libAddBtn">Agregar PDF a biblioteca</button>
      <input id="libFile" type="file" accept="application/pdf" multiple style="display:none;" />
      <span id="libMsg" style="margin-left:10px;color:#060;"></span>
    </div>
    <table id="libTable" style="width:100%;border-collapse:collapse;">
      <thead>
        <tr style="text-align:left;border-bottom:2px solid #ccc;">
          <th>Nombre</th><th>Tamaño</th><th>Fecha</th><th></th>
        </tr>
      </thead>
      <tbody id="libBody"></tbody>
    </table>
  </div>
`;
document.body.appendChild(libModal);

const libBody = document.getElementById("libBody");
const libMsg = document.getElementById("libMsg");
const libFile = document.getElementById("libFile");

async function renderLibrary() {
  const docs = await libList();
  libBody.innerHTML = "";
  if (!docs.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = '<td colspan="4" style="padding:12px;color:#666;">La biblioteca está vacía.</td>';
    libBody.appendChild(tr);
    return;
  }
  docs.forEach((doc) => {
    const tr = document.createElement("tr");
    tr.style.borderBottom = "1px solid #eee";

    const tdName = document.createElement("td");
    tdName.style.padding = "8px 4px";
    tdName.textContent = doc.name;

    const tdSize = document.createElement("td");
    tdSize.textContent = (doc.size / 1024).toFixed(0) + " KB";

    const tdDate = document.createElement("td");
    tdDate.textContent = new Date(doc.date).toLocaleString();

    const tdAct = document.createElement("td");
    tdAct.style.textAlign = "right";

    const btnOpen = document.createElement("button");
    btnOpen.textContent = "Abrir";
    btnOpen.addEventListener("click", async () => {
      const saved = await libGet(doc.id);
      const buf = await saved.blob.arrayBuffer();
      libModal.style.display = "none";
      // open() está interceptado: pide verificación facial antes de abrir
      await window.PDFViewerApplication.open({
        data: new Uint8Array(buf),
        filename: saved.name,
      });
    });

    const btnDel = document.createElement("button");
    btnDel.textContent = "Eliminar";
    btnDel.style.marginLeft = "6px";
    btnDel.addEventListener("click", async () => {
      if (!confirm(`¿Eliminar "${doc.name}" de la biblioteca?`)) return;
      await libDelete(doc.id);
      renderLibrary();
    });

    tdAct.append(btnOpen, btnDel);
    tr.append(tdName, tdSize, tdDate, tdAct);
    libBody.appendChild(tr);
  });
}

async function openLibrary() {
  libMsg.textContent = "";
  await renderLibrary();
  libModal.style.display = "flex";
}

document.getElementById("libAddBtn").addEventListener("click", () => libFile.click());
document.getElementById("libClose").addEventListener("click", () => {
  libModal.style.display = "none";
});

libFile.addEventListener("change", async () => {
  const files = Array.from(libFile.files);
  for (const f of files) {
    await libAdd({ name: f.name, size: f.size, date: Date.now(), blob: f });
  }
  libFile.value = "";
  libMsg.textContent = `${files.length} documento(s) agregado(s).`;
  renderLibrary();
});

// Botón en el panel flotante
const btnLib = document.createElement("button");
btnLib.textContent = "Biblioteca";
btnLib.addEventListener("click", openLibrary);
panel.appendChild(btnLib);






// ===== Identidad visual ApexPDF =====
const APP_NAME = "ApexPDF";

// pdf.js cambia el título al nombre del PDF abierto; se mantiene la marca
function applyTitle() {
  const t = document.title;
  if (t === APP_NAME || t.endsWith(" - " + APP_NAME)) return;
  document.title = t ? `${t} - ${APP_NAME}` : APP_NAME;
}
applyTitle();
const titleEl = document.querySelector("title");
if (titleEl) {
  new MutationObserver(applyTitle).observe(titleEl, { childList: true });
}

// Logo y nombre en la barra
const brand = document.createElement("div");
brand.id = "apexBrand";
brand.innerHTML = `<img id="apexLogo" src="apexpdf-logo.png" alt="" />${APP_NAME}`;
const tb = document.getElementById("toolbarViewerLeft");
if (tb) tb.appendChild(brand);

// Ventana "Acerca de"
const about = document.createElement("div");
about.style.cssText =
  "position:fixed;inset:0;z-index:2000;background:#000a;display:none;" +
  "align-items:center;justify-content:center;font:14px sans-serif;";
about.innerHTML = `
  <div style="background:#fff;color:#111;border-radius:12px;padding:24px;width:460px;max-width:92vw;">
    <h2 style="margin:0 0 8px;">${APP_NAME}</h2>
    <p>Visor de PDF con verificación facial, desarrollado como proyecto académico.</p>
    <p>Está basado en <b>PDF.js</b>, proyecto de <b>Mozilla</b>, distribuido bajo la
       licencia <b>Apache 2.0</b>. Se reconoce y respeta la autoría original.</p>
    <p><a href="https://github.com/mozilla/pdf.js" target="_blank" rel="noopener">github.com/mozilla/pdf.js</a></p>
    <button id="aboutClose">Cerrar</button>
  </div>`;
document.body.appendChild(about);
document.getElementById("aboutClose").addEventListener("click", () => {
  about.style.display = "none";
});

const btnAbout = document.createElement("button");
btnAbout.textContent = "Acerca de";
btnAbout.addEventListener("click", () => (about.style.display = "flex"));
panel.appendChild(btnAbout);








  // ===== Inicio =====
  async function init() {
    try {
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODELS_PATH),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODELS_PATH),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODELS_PATH),
      ]);
      status.textContent = "Iniciando cámara...";
      await startCamera();

      users = loadUsers();
      if (users.length) {
        status.textContent = "Verificando rostro...";
        startRecognition();
      } else {
        showRegisterMode(false);
      }
    } catch (err) {
      status.textContent = "Error: " + err.message;
      console.error(err);
    }
  }

  init();
})();