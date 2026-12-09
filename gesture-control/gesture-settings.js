/*
 * ApexPDF Reader - Panel de ajustes de gestos.
 * Agrega un boton "Gestos" y un panel para cambiar en vivo cuantos dedos,
 * la velocidad, la distancia, etc. Los cambios se aplican al instante y se
 * guardan en el navegador (localStorage).
 * Requiere gesture-engine.js cargado antes.
 */
(function () {
  "use strict";

  const Engine = window.HandGestureEngine;
  if (!Engine || typeof Engine.applyConfig !== "function") {
    console.warn("[Gestos] gesture-settings.js necesita la version nueva de gesture-engine.js");
    return;
  }

  const FIELDS = [
    {
      group: "Cambio de página"
    },
    {
      key: "swipeFingers", type: "select", number: true,
      label: "Dedos para cambiar de página",
      options: [
        [1, "1 dedo (índice)"],
        [2, "2 dedos (índice y medio)"],
        [3, "3 dedos"],
        [4, "4 dedos (mano abierta)"]
      ]
    },
    {
      key: "swipeFingersMode", type: "select",
      label: "Cómo se cuentan los dedos",
      options: [
        ["min", "Al menos esos dedos (tolerante)"],
        ["exact", "Exactamente esos dedos (estricto)"]
      ]
    },
    {
      key: "fingerExtendRatio", type: "range", min: 1.0, max: 1.3, step: 0.01, digits: 2,
      label: "Exigencia para contar un dedo",
      hint: "Menor = reconoce los dedos con más facilidad"
    },
    {
      key: "swipeSensitivity", type: "range", min: 0.5, max: 3, step: 0.1, digits: 1,
      label: "Sensibilidad del deslizamiento",
      hint: "Mayor = cambia de página con menos movimiento"
    },
    {
      key: "swipeDistance", type: "range", min: 0.05, max: 0.4, step: 0.01, digits: 2,
      label: "Distancia mínima del movimiento",
      hint: "Menor = basta un movimiento corto"
    },
    {
      key: "swipeMinSpeed", type: "range", min: 0.1, max: 1, step: 0.05, digits: 2,
      label: "Velocidad mínima",
      hint: "Menor = acepta movimientos más lentos"
    },
    {
      key: "swipeCooldownMs", type: "range", min: 300, max: 2000, step: 100, digits: 0, unit: " ms",
      label: "Pausa entre gestos",
      hint: "Tiempo de espera antes de aceptar otro cambio de página"
    },
    {
      key: "invertX", type: "checkbox",
      label: "Invertir dirección (derecha ↔ izquierda)"
    },
    {
      group: "Zoom"
    },
    {
      key: "zoomSensitivity", type: "range", min: 0.5, max: 2, step: 0.1, digits: 1,
      label: "Sensibilidad del zoom"
    }
  ];

  const ACTION_LABELS = {
    next: "Página siguiente",
    prev: "Página anterior",
    zoomIn: "Acercar (zoom +)",
    zoomOut: "Alejar (zoom -)"
  };
  const FINGER_NAMES = ["índice", "medio", "anular", "meñique"];

  // ---------- Estilos ----------
  const style = document.createElement("style");
  style.textContent = [
    ".apexg-btn{position:fixed;right:16px;bottom:64px;z-index:9000;padding:8px 14px;border:0;border-radius:999px;",
    "background:#5b45f0;color:#fff;font:600 13px/1 system-ui,Segoe UI,Arial,sans-serif;cursor:pointer;",
    "box-shadow:0 2px 10px rgba(0,0,0,.35)}",
    ".apexg-btn:hover{background:#6d5af5}",
    ".apexg-btn:focus-visible,.apexg-panel button:focus-visible{outline:2px solid #fff;outline-offset:2px}",
    ".apexg-panel{position:fixed;right:16px;bottom:108px;z-index:9001;width:330px;max-height:calc(100vh - 140px);",
    "overflow:auto;padding:14px 16px;border-radius:12px;background:#1e1b3a;color:#f2f1ff;",
    "font:13px/1.35 system-ui,Segoe UI,Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)}",
    ".apexg-panel[hidden]{display:none}",
    ".apexg-panel h2{margin:0 0 8px;font-size:15px}",
    ".apexg-panel h3{margin:14px 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#a9a3ff}",
    ".apexg-field{margin:9px 0}",
    ".apexg-field label{display:flex;justify-content:space-between;gap:8px;font-weight:600}",
    ".apexg-field .apexg-val{color:#a9a3ff;font-weight:600}",
    ".apexg-field select,.apexg-field input[type=range]{width:100%;margin-top:4px}",
    ".apexg-field select{padding:5px;border-radius:6px;border:1px solid #4a4580;background:#2a2650;color:#fff}",
    ".apexg-hint{margin-top:2px;font-size:11px;color:#b9b5e6}",
    ".apexg-check{display:flex;align-items:center;gap:8px;font-weight:600}",
    ".apexg-mon{margin-top:10px;padding:8px 10px;border-radius:8px;background:#141230;font-size:12px}",
    ".apexg-mon div{margin:2px 0}",
    ".apexg-ok{color:#5ee08a}.apexg-no{color:#ff8f8f}",
    ".apexg-actions{display:flex;gap:8px;margin-top:12px}",
    ".apexg-actions button{flex:1;padding:7px 10px;border:0;border-radius:8px;cursor:pointer;font-weight:600}",
    ".apexg-reset{background:#3a3566;color:#fff}.apexg-close{background:#5b45f0;color:#fff}"
  ].join("");
  document.head.appendChild(style);

  // ---------- Construccion del panel ----------
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "apexg-btn";
  btn.textContent = "⚙ Gestos";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");

  const panel = document.createElement("div");
  panel.className = "apexg-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Ajustes de gestos");

  const title = document.createElement("h2");
  title.textContent = "Ajustes de gestos";
  panel.appendChild(title);

  const controls = {}; // key -> { input, valueEl, field }

  function fmt(field, v) {
    const n = Number(v);
    return (isFinite(n) ? n.toFixed(field.digits || 0) : v) + (field.unit || "");
  }

  FIELDS.forEach((field, idx) => {
    if (field.group) {
      const h = document.createElement("h3");
      h.textContent = field.group;
      panel.appendChild(h);
      return;
    }
    const wrap = document.createElement("div");
    wrap.className = "apexg-field";
    const id = "apexg-" + field.key;

    if (field.type === "checkbox") {
      const lab = document.createElement("label");
      lab.className = "apexg-check";
      lab.htmlFor = id;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = id;
      lab.appendChild(input);
      lab.appendChild(document.createTextNode(field.label));
      wrap.appendChild(lab);
      input.addEventListener("change", () => {
        Engine.applyConfig({ [field.key]: input.checked });
      });
      controls[field.key] = { input, field };
    } else {
      const lab = document.createElement("label");
      lab.htmlFor = id;
      const name = document.createElement("span");
      name.textContent = field.label;
      const valueEl = document.createElement("span");
      valueEl.className = "apexg-val";
      lab.appendChild(name);
      if (field.type === "range") lab.appendChild(valueEl);
      wrap.appendChild(lab);

      let input;
      if (field.type === "select") {
        input = document.createElement("select");
        field.options.forEach(([val, text]) => {
          const o = document.createElement("option");
          o.value = String(val);
          o.textContent = text;
          input.appendChild(o);
        });
        input.addEventListener("change", () => {
          const v = field.number ? Number(input.value) : input.value;
          Engine.applyConfig({ [field.key]: v });
        });
      } else {
        input = document.createElement("input");
        input.type = "range";
        input.min = field.min;
        input.max = field.max;
        input.step = field.step;
        input.addEventListener("input", () => {
          const v = parseFloat(input.value);
          valueEl.textContent = fmt(field, v);
          Engine.applyConfig({ [field.key]: v });
        });
      }
      input.id = id;
      wrap.appendChild(input);
      if (field.hint) {
        const hint = document.createElement("div");
        hint.className = "apexg-hint";
        hint.textContent = field.hint;
        wrap.appendChild(hint);
      }
      controls[field.key] = { input, valueEl, field };
    }
    panel.appendChild(wrap);
  });

  // Monitor en vivo
  const monTitle = document.createElement("h3");
  monTitle.textContent = "Lo que ve la cámara";
  panel.appendChild(monTitle);
  const mon = document.createElement("div");
  mon.className = "apexg-mon";
  mon.setAttribute("aria-live", "off");
  const monHand = document.createElement("div");
  const monFingers = document.createElement("div");
  const monPose = document.createElement("div");
  const monMove = document.createElement("div");
  const monLast = document.createElement("div");
  [monHand, monFingers, monPose, monMove, monLast].forEach((el) => mon.appendChild(el));
  panel.appendChild(mon);

  const actions = document.createElement("div");
  actions.className = "apexg-actions";
  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "apexg-reset";
  resetBtn.textContent = "Restablecer";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "apexg-close";
  closeBtn.textContent = "Cerrar";
  actions.appendChild(resetBtn);
  actions.appendChild(closeBtn);
  panel.appendChild(actions);

  document.body.appendChild(btn);
  document.body.appendChild(panel);

  // ---------- Sincronizar controles con la configuracion actual ----------
  function syncControls() {
    const cfg = Engine.getConfig();
    Object.keys(controls).forEach((key) => {
      const c = controls[key];
      const v = cfg[key];
      if (c.field.type === "checkbox") {
        c.input.checked = !!v;
      } else if (c.field.type === "select") {
        c.input.value = String(v);
      } else {
        c.input.value = v;
        c.valueEl.textContent = fmt(c.field, v);
      }
    });
  }

  // ---------- Monitor ----------
  let lastEvent = null;
  window.addEventListener("bienpdf:gesture", (e) => {
    const a = e && e.detail && e.detail.action;
    if (a) lastEvent = { label: ACTION_LABELS[a] || a, t: Date.now() };
  });

  function updateMonitor() {
    const inst = Engine.instances[Engine.instances.length - 1];
    const d = inst ? inst.getDebug() : {};
    const hasHand = d && Array.isArray(d.ext);

    monHand.textContent = hasHand ? "Mano: detectada" : "Mano: no detectada (muéstrala a la cámara)";
    if (hasHand) {
      const names = d.ext.map((u, i) => (u ? FINGER_NAMES[i] : null)).filter(Boolean);
      monFingers.textContent = "Dedos extendidos: " + (names.length ? names.join(", ") : "ninguno");
      monPose.textContent = "";
      const ok = document.createElement("span");
      ok.className = d.swipePose ? "apexg-ok" : "apexg-no";
      ok.textContent = d.swipePose ? "✔ Pose lista para cambiar de página" : "✘ La pose no cumple los dedos elegidos";
      monPose.appendChild(ok);
      const pct = Math.round(Math.abs(d.dx || 0) * 100);
      const needPct = Math.round((d.need || 0) * 100);
      monMove.textContent = "Movimiento: " + pct + " % de " + needPct + " % necesario";
    } else {
      monFingers.textContent = "";
      monPose.textContent = "";
      monMove.textContent = "";
    }
    if (lastEvent && Date.now() - lastEvent.t < 4000) {
      monLast.textContent = "Último gesto: " + lastEvent.label;
    } else {
      monLast.textContent = "Último gesto: —";
    }
  }

  let timer = null;
  function startMonitor() {
    if (timer) return;
    updateMonitor();
    timer = setInterval(updateMonitor, 250);
  }
  function stopMonitor() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  // ---------- Abrir / cerrar ----------
  function openPanel() {
    syncControls();
    panel.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    startMonitor();
  }
  function closePanel() {
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    stopMonitor();
  }

  btn.addEventListener("click", () => (panel.hidden ? openPanel() : closePanel()));
  closeBtn.addEventListener("click", closePanel);
  resetBtn.addEventListener("click", () => {
    Engine.resetConfig();
    syncControls();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) {
      closePanel();
      btn.focus();
    }
  });

  // ---------- Ocultar mientras el bloqueo facial esta activo ----------
  const overlay = document.getElementById("faceLockOverlay");
  function locked() {
    return !!overlay && !overlay.classList.contains("hidden");
  }
  function syncLock() {
    const isLocked = locked();
    btn.style.display = isLocked ? "none" : "";
    if (isLocked) closePanel();
  }
  if (overlay) {
    new MutationObserver(syncLock).observe(overlay, {
      attributes: true,
      attributeFilter: ["class"]
    });
  }
  syncLock();
})();
