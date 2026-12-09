/*
 * ApexPDF Reader - Panel de ajustes de gestos.
 * Agrega un boton "Gestos" y un panel para cambiar en vivo cuantos dedos,
 * la velocidad, la distancia, etc. Incluye un visor que dibuja tu mano
 * (en espejo) y marca en verde los dedos bien puestos y en rojo los que
 * hay que subir o bajar. Los cambios se guardan en el navegador.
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
    { group: "Cambio de página" },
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
    { key: "invertX", type: "checkbox", label: "Invertir dirección (derecha ↔ izquierda)" },
    { group: "Zoom" },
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

  // Conexiones de los 21 puntos de la mano (MediaPipe)
  const FINGER_BONES = [
    [[5, 6], [6, 7], [7, 8]],       // indice
    [[9, 10], [10, 11], [11, 12]],  // medio
    [[13, 14], [14, 15], [15, 16]], // anular
    [[17, 18], [18, 19], [19, 20]]  // menique
  ];
  const PALM_BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 9], [9, 13], [13, 17], [0, 17]];
  const TIPS = [8, 12, 16, 20];

  const C_OK = "#3ddc84";
  const C_BAD = "#ff6b6b";
  const C_FREE = "#8e89d6";
  const C_PALM = "#cfcaff";

  // ---------- Estilos ----------
  const style = document.createElement("style");
  style.textContent = [
    ".apexg-btn{position:fixed;right:16px;bottom:64px;z-index:9000;padding:8px 14px;border:0;border-radius:999px;",
    "background:#5b45f0;color:#fff;font:600 13px/1 system-ui,Segoe UI,Arial,sans-serif;cursor:pointer;",
    "box-shadow:0 2px 10px rgba(0,0,0,.35)}",
    ".apexg-btn:hover{background:#6d5af5}",
    ".apexg-btn:focus-visible,.apexg-panel button:focus-visible{outline:2px solid #fff;outline-offset:2px}",
    ".apexg-panel{position:fixed;right:16px;bottom:108px;z-index:9001;width:330px;max-height:calc(100vh - 140px);",
    "display:flex;flex-direction:column;overflow:hidden;border-radius:12px;background:#1e1b3a;color:#f2f1ff;",
    "font:13px/1.35 system-ui,Segoe UI,Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)}",
    ".apexg-panel[hidden]{display:none}",
    ".apexg-head{flex:none;padding:12px 16px 10px;border-bottom:1px solid #2f2a5c}",
    ".apexg-body{flex:1 1 auto;overflow:auto;padding:2px 16px 10px}",
    ".apexg-foot{flex:none;padding:10px 16px 14px;border-top:1px solid #2f2a5c}",
    ".apexg-panel h2{margin:0 0 8px;font-size:15px}",
    ".apexg-panel h3{margin:14px 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#a9a3ff}",
    ".apexg-canvas{display:block;width:100%;height:auto;box-sizing:border-box;border:3px solid #3a3566;",
    "border-radius:10px;background:#0f0d24}",
    ".apexg-canvas.apexg-isok{border-color:#3ddc84}.apexg-canvas.apexg-isbad{border-color:#ff6b6b}",
    ".apexg-guide{margin-top:8px;font-size:13px;font-weight:700;min-height:18px}",
    ".apexg-small{margin-top:2px;font-size:11px;color:#b9b5e6}",
    ".apexg-field{margin:9px 0}",
    ".apexg-field label{display:flex;justify-content:space-between;gap:8px;font-weight:600}",
    ".apexg-field .apexg-val{color:#a9a3ff;font-weight:600}",
    ".apexg-field select,.apexg-field input[type=range]{width:100%;margin-top:4px}",
    ".apexg-field select{padding:5px;border-radius:6px;border:1px solid #4a4580;background:#2a2650;color:#fff}",
    ".apexg-hint{margin-top:2px;font-size:11px;color:#b9b5e6}",
    ".apexg-check{display:flex;align-items:center;gap:8px;font-weight:600}",
    ".apexg-mon{margin-top:6px;padding:8px 10px;border-radius:8px;background:#141230;font-size:12px}",
    ".apexg-mon div{margin:2px 0}",
    ".apexg-ok{color:#5ee08a}.apexg-no{color:#ff8f8f}",
    ".apexg-actions{display:flex;gap:8px}",
    ".apexg-actions button{flex:1;padding:7px 10px;border:0;border-radius:8px;cursor:pointer;font-weight:600}",
    ".apexg-reset{background:#3a3566;color:#fff}.apexg-close{background:#5b45f0;color:#fff}"
  ].join("");
  document.head.appendChild(style);

  // ---------- Boton y panel ----------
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

  // Cabecera fija: titulo + visor de la mano + guia
  const head = document.createElement("div");
  head.className = "apexg-head";
  const title = document.createElement("h2");
  title.textContent = "Ajustes de gestos";
  head.appendChild(title);

  const canvas = document.createElement("canvas");
  canvas.className = "apexg-canvas";
  canvas.width = 240;
  canvas.height = 180;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Vista de tu mano con los dedos que cumplen el gesto");
  head.appendChild(canvas);
  const ctx = canvas.getContext ? canvas.getContext("2d") : null;

  const guide = document.createElement("div");
  guide.className = "apexg-guide";
  head.appendChild(guide);
  const small = document.createElement("div");
  small.className = "apexg-small";
  small.textContent = "Verde = bien · Rojo = súbelo o bájalo · Lila = no importa. El pulgar no cuenta.";
  head.appendChild(small);
  panel.appendChild(head);

  // Cuerpo con scroll: campos + monitor
  const body = document.createElement("div");
  body.className = "apexg-body";
  panel.appendChild(body);

  const controls = {}; // key -> { input, valueEl, field }

  function fmt(field, v) {
    const n = Number(v);
    return (isFinite(n) ? n.toFixed(field.digits || 0) : v) + (field.unit || "");
  }

  FIELDS.forEach((field) => {
    if (field.group) {
      const h = document.createElement("h3");
      h.textContent = field.group;
      body.appendChild(h);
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
    body.appendChild(wrap);
  });

  // Monitor de texto
  const monTitle = document.createElement("h3");
  monTitle.textContent = "Lo que ve la cámara";
  body.appendChild(monTitle);
  const mon = document.createElement("div");
  mon.className = "apexg-mon";
  const monHand = document.createElement("div");
  const monFingers = document.createElement("div");
  const monMove = document.createElement("div");
  const monLast = document.createElement("div");
  [monHand, monFingers, monMove, monLast].forEach((el) => mon.appendChild(el));
  body.appendChild(mon);

  // Pie fijo con botones
  const foot = document.createElement("div");
  foot.className = "apexg-foot";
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
  foot.appendChild(actions);
  panel.appendChild(foot);

  document.body.appendChild(btn);
  document.body.appendChild(panel);

  // ---------- Sincronizar controles ----------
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

  // ---------- Logica de la pose ----------
  function fingerCount(cfg) {
    const n = Math.round(Number(cfg.swipeFingers));
    return Math.max(1, Math.min(4, isFinite(n) ? n : 2));
  }

  // 'ok' = bien puesto, 'bad' = hay que subirlo o bajarlo, 'free' = no importa
  function fingerStatus(cfg, ext) {
    const n = fingerCount(cfg);
    return ext.map((up, i) => {
      if (i < n) return up ? "ok" : "bad";
      if (cfg.swipeFingersMode === "exact") return up ? "bad" : "ok";
      return "free";
    });
  }

  function guidance(cfg, ext) {
    const n = fingerCount(cfg);
    const up = [];
    const down = [];
    for (let i = 0; i < 4; i++) {
      if (i < n && !ext[i]) up.push(FINGER_NAMES[i]);
      if (i >= n && cfg.swipeFingersMode === "exact" && ext[i]) down.push(FINGER_NAMES[i]);
    }
    return { up, down };
  }

  // ---------- Dibujo del visor ----------
  function colorFor(status) {
    return status === "ok" ? C_OK : status === "bad" ? C_BAD : C_FREE;
  }

  function line(a, b, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  function dot(p, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
    ctx.fill();
  }

  function badge(ok, W) {
    const cx = W - 24;
    const cy = 24;
    dot([cx, cy], 16, ok ? C_OK : C_BAD);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (ok) {
      ctx.moveTo(cx - 7, cy + 1);
      ctx.lineTo(cx - 2, cy + 6);
      ctx.lineTo(cx + 8, cy - 6);
    } else {
      ctx.moveTo(cx - 6, cy - 6);
      ctx.lineTo(cx + 6, cy + 6);
      ctx.moveTo(cx + 6, cy - 6);
      ctx.lineTo(cx - 6, cy + 6);
    }
    ctx.stroke();
  }

  function draw(view, cfg) {
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    if (!view) {
      ctx.fillStyle = "#b9b5e6";
      ctx.font = "14px system-ui, Segoe UI, Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Muestra tu mano a la cámara", W / 2, H / 2);
      return;
    }

    const status = fingerStatus(cfg, view.ext);
    const pt = (i) => [(1 - view.lm[i].x) * W, view.lm[i].y * H]; // espejo

    PALM_BONES.forEach(([a, b]) => line(pt(a), pt(b), C_PALM, 3));
    FINGER_BONES.forEach((bones, fi) => {
      const color = colorFor(status[fi]);
      // la base del dedo conecta con la palma
      bones.forEach(([a, b]) => line(pt(a), pt(b), color, 5));
    });
    view.lm.forEach((_, i) => {
      if (TIPS.indexOf(i) === -1) dot(pt(i), 3, "#ffffff");
    });
    TIPS.forEach((tip, fi) => dot(pt(tip), 6, colorFor(status[fi])));

    badge(!!view.swipePose, W);
  }

  // ---------- Actualizacion (visor + textos) ----------
  let lastEvent = null;
  window.addEventListener("bienpdf:gesture", (e) => {
    const a = e && e.detail && e.detail.action;
    if (a) lastEvent = { label: ACTION_LABELS[a] || a, t: Date.now() };
  });

  function tick() {
    const inst = Engine.instances[Engine.instances.length - 1];
    const cfg = Engine.getConfig();
    const view = inst && typeof inst.getView === "function" ? inst.getView() : null;
    const dbg = inst ? inst.getDebug() : {};

    // Ajusta la proporcion del visor a la de la camara
    if (view && view.asp) {
      const h = Math.round(canvas.width / view.asp);
      if (h > 60 && Math.abs(h - canvas.height) > 2) canvas.height = h;
    }
    draw(view, cfg);

    canvas.classList.toggle("apexg-isok", !!view && !!view.swipePose);
    canvas.classList.toggle("apexg-isbad", !!view && !view.swipePose);

    // Guia en palabras
    guide.className = "apexg-guide";
    if (!view) {
      guide.textContent = "Muestra tu mano a la cámara";
    } else {
      const g = guidance(cfg, view.ext);
      if (!g.up.length && !g.down.length) {
        guide.textContent = "✔ Pose correcta: desliza de lado a lado";
        guide.classList.add("apexg-ok");
      } else {
        const parts = [];
        if (g.up.length) parts.push("Sube: " + g.up.join(", "));
        if (g.down.length) parts.push("Baja: " + g.down.join(", "));
        guide.textContent = "✘ " + parts.join(" · ");
        guide.classList.add("apexg-no");
      }
    }

    // Textos del monitor
    monHand.textContent = view ? "Mano: detectada" : "Mano: no detectada";
    if (view) {
      const names = view.ext.map((u, i) => (u ? FINGER_NAMES[i] : null)).filter(Boolean);
      monFingers.textContent = "Dedos extendidos: " + (names.length ? names.join(", ") : "ninguno");
      if (dbg && typeof dbg.dx === "number") {
        const pct = Math.round(Math.abs(dbg.dx) * 100);
        const needPct = Math.round((dbg.need || 0) * 100);
        monMove.textContent = "Movimiento: " + pct + " % de " + needPct + " % necesario";
      } else {
        monMove.textContent = "Movimiento: —";
      }
    } else {
      monFingers.textContent = "";
      monMove.textContent = "";
    }
    monLast.textContent = lastEvent && Date.now() - lastEvent.t < 4000
      ? "Último gesto: " + lastEvent.label
      : "Último gesto: —";
  }

  let raf = 0;
  let lastDraw = 0;
  function loop(ts) {
    raf = window.requestAnimationFrame(loop);
    if (ts - lastDraw < 55) return; // ~18 cuadros por segundo
    lastDraw = ts;
    tick();
  }
  function startLoop() {
    if (raf) return;
    tick();
    raf = window.requestAnimationFrame(loop);
  }
  function stopLoop() {
    if (raf) window.cancelAnimationFrame(raf);
    raf = 0;
  }

  // ---------- Abrir / cerrar ----------
  function openPanel() {
    syncControls();
    panel.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    startLoop();
  }
  function closePanel() {
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    stopLoop();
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
