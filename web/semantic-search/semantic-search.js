// Búsqueda semántica para BienPDF Reader (basado en PDF.js, licencia Apache 2.0)
// Módulo independiente: no modifica el código original del visor.
// Autor de este módulo: Jhon Jairo Sandoval Leon

const MODELO = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const URL_TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3";
const TAM_TROZO = 500;
const RESULTADOS_MAX = 5;

let cargandoModelo = null;
const indices = new Map(); // clave del documento -> promesa del índice

// ---------- Esperar a que el visor exista ----------
function esperarVisor() {
  return new Promise(function (resolver) {
    (function revisar() {
      if (window.PDFViewerApplication) {
        resolver(window.PDFViewerApplication);
      } else {
        setTimeout(revisar, 100);
      }
    })();
  });
}

// ---------- Modelo (se carga solo cuando se necesita) ----------
function cargarModelo() {
  if (!cargandoModelo) {
    cargandoModelo = import(URL_TRANSFORMERS)
      .then(function (m) { return m.pipeline("feature-extraction", MODELO); })
      .catch(function (error) { cargandoModelo = null; throw error; });
  }
  return cargandoModelo;
}

// ---------- Base de datos (IndexedDB) ----------
function abrirBD() {
  return new Promise(function (resolver, rechazar) {
    const pedido = indexedDB.open("bienpdf-semantic", 1);
    pedido.onupgradeneeded = function () {
      pedido.result.createObjectStore("indices", { keyPath: "clave" });
    };
    pedido.onsuccess = function () { resolver(pedido.result); };
    pedido.onerror = function () { rechazar(pedido.error); };
  });
}

function leer(bd, clave) {
  return new Promise(function (resolver, rechazar) {
    const pedido = bd.transaction("indices").objectStore("indices").get(clave);
    pedido.onsuccess = function () { resolver(pedido.result); };
    pedido.onerror = function () { rechazar(pedido.error); };
  });
}

function guardar(bd, registro) {
  return new Promise(function (resolver, rechazar) {
    const tx = bd.transaction("indices", "readwrite");
    tx.objectStore("indices").put(registro);
    tx.oncomplete = function () { resolver(); };
    tx.onerror = function () { rechazar(tx.error); };
  });
}

// ---------- Cortar texto en trozos ----------
function cortar(texto, max) {
  const palabras = texto.split(/\s+/);
  const trozos = [];
  let actual = "";
  for (const palabra of palabras) {
    if (actual && (actual + " " + palabra).length > max) {
      trozos.push(actual);
      actual = palabra;
    } else {
      actual = actual ? actual + " " + palabra : palabra;
    }
  }
  if (actual) trozos.push(actual);
  return trozos;
}

function similitud(a, b) {
  let suma = 0;
  for (let i = 0; i < a.length; i++) suma += a[i] * b[i];
  return suma;
}

// ---------- Indexar el documento abierto ----------
function obtenerIndice(app, progreso) {
  const pdf = app.pdfDocument;
  const clave = pdf.fingerprints[0] + "-v2";
  if (indices.has(clave)) return indices.get(clave);

  const promesa = (async function () {
    const bd = await abrirBD();
    let registro = await leer(bd, clave);
    if (registro) return registro;

    progreso("Cargando el modelo (la primera vez tarda)...", 0, 1);
    const extractor = await cargarModelo();

    const trozos = [];
    const vectores = [];

    for (let n = 1; n <= pdf.numPages; n++) {
      progreso("Indexando página " + n + " de " + pdf.numPages + "...", n - 1, pdf.numPages);
      const pagina = await pdf.getPage(n);
      const contenido = await pagina.getTextContent();
      const texto = contenido.items
        .map(function (item) { return item.str; })
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!texto) continue;

      // Descarta trozos con texto ilegible (por ejemplo, letras raras de gráficos)
      const lista = cortar(texto, TAM_TROZO).filter(function (t) {
        const letras = (t.match(/[A-Za-zÁÉÍÓÚáéíóúÑñÜü]/g) || []).length;
        return letras / t.length >= 0.6;
      });
      for (let i = 0; i < lista.length; i += 8) {
        const lote = lista.slice(i, i + 8);
        const salida = await extractor(lote, { pooling: "mean", normalize: true });
        const v = salida.tolist();
        for (let j = 0; j < lote.length; j++) {
          trozos.push({ pagina: n, texto: lote[j] });
          vectores.push(v[j]);
        }
      }
    }

    registro = {
      clave: clave,
      nombre: document.title || "documento.pdf",
      fecha: new Date().toISOString(),
      trozos: trozos,
      vectores: vectores
    };
    await guardar(bd, registro);
    return registro;
  })();

  indices.set(clave, promesa);
  promesa.catch(function () { indices.delete(clave); });
  return promesa;
}

// ---------- Interfaz ----------
function crearInterfaz() {
  const estilo = document.createElement("style");
  estilo.textContent = `
    #ss-boton { position: fixed; right: 16px; bottom: 16px; z-index: 100000;
      padding: 10px 14px; border: 0; border-radius: 20px; background: #1B7482;
      color: #fff; font: 14px sans-serif; cursor: pointer;
      box-shadow: 0 2px 8px rgba(0,0,0,.3); }
    #ss-panel { position: fixed; right: 16px; bottom: 64px; z-index: 100000;
      width: 340px; max-height: 70vh; overflow-y: auto; padding: 12px;
      background: #fff; color: #222; font: 14px sans-serif; border-radius: 8px;
      box-shadow: 0 4px 16px rgba(0,0,0,.35); display: none; }
    #ss-panel.abierto { display: block; }
    #ss-panel .ss-cab { display: flex; justify-content: space-between; margin-bottom: 8px; }
    #ss-panel .ss-fila { display: flex; gap: 6px; }
    #ss-panel input { flex: 1; padding: 6px; font-size: 14px; }
    #ss-panel button { padding: 6px 10px; cursor: pointer; }
    #ss-estado { margin: 8px 0; color: #555; font-size: 13px; }
    #ss-barra { width: 100%; }
    .ss-res { border: 1px solid #ccc; border-radius: 6px; padding: 8px;
      margin-top: 8px; cursor: pointer; }
    .ss-res:hover { background: #eef6f7; }
    .ss-puntaje { font-weight: bold; color: #1B7482; margin-bottom: 4px; }
  `;
  document.head.appendChild(estilo);

  const boton = document.createElement("button");
  boton.id = "ss-boton";
  boton.textContent = "Búsqueda semántica";

  const panel = document.createElement("div");
  panel.id = "ss-panel";
  panel.innerHTML =
    '<div class="ss-cab"><b>Búsqueda semántica</b><button id="ss-cerrar" title="Cerrar">×</button></div>' +
    '<div class="ss-fila"><input id="ss-caja" type="text" placeholder="Escribe una idea...">' +
    '<button id="ss-buscar">Buscar</button></div>' +
    '<div id="ss-estado"></div>' +
    '<progress id="ss-barra" value="0" max="1" hidden></progress>' +
    '<div id="ss-resultados"></div>';

  document.body.appendChild(boton);
  document.body.appendChild(panel);

  return {
    boton: boton,
    panel: panel,
    caja: panel.querySelector("#ss-caja"),
    botonBuscar: panel.querySelector("#ss-buscar"),
    cerrar: panel.querySelector("#ss-cerrar"),
    estado: panel.querySelector("#ss-estado"),
    barra: panel.querySelector("#ss-barra"),
    resultados: panel.querySelector("#ss-resultados")
  };
}

// ---------- Programa principal ----------
(async function () {
  const app = await esperarVisor();
  await app.initializedPromise;
  const ui = crearInterfaz();
  let ocupado = false;

  function mostrarProgreso(mensaje, hecho, total) {
    ui.estado.textContent = mensaje;
    ui.barra.hidden = false;
    ui.barra.max = total;
    ui.barra.value = hecho;
  }

  function irAPagina(n) {
    app.pdfViewer.currentPageNumber = n;
  }

  async function buscar() {
    const pregunta = ui.caja.value.trim();
    if (!pregunta || ocupado) return;

    if (!app.pdfDocument) {
      ui.estado.textContent = "Abre primero un PDF.";
      return;
    }

    ocupado = true;
    ui.botonBuscar.disabled = true;
    ui.resultados.textContent = "";

    try {
      const registro = await obtenerIndice(app, mostrarProgreso);
      ui.estado.textContent = "Buscando...";
      ui.barra.hidden = true;

      const extractor = await cargarModelo();
      const salida = await extractor([pregunta], { pooling: "mean", normalize: true });
      const vectorPregunta = salida.tolist()[0];

      const lista = registro.trozos.map(function (trozo, i) {
        return {
          pagina: trozo.pagina,
          texto: trozo.texto,
          puntaje: similitud(vectorPregunta, registro.vectores[i])
        };
      });
      lista.sort(function (a, b) { return b.puntaje - a.puntaje; });

      ui.estado.textContent = "Haz clic en un resultado para ir a esa página.";

      for (const item of lista.slice(0, RESULTADOS_MAX)) {
        const tarjeta = document.createElement("div");
        tarjeta.className = "ss-res";

        const cab = document.createElement("div");
        cab.className = "ss-puntaje";
        cab.textContent = "Página " + item.pagina + " - parecido: " + item.puntaje.toFixed(3);

        const cuerpo = document.createElement("div");
        cuerpo.textContent = item.texto.length > 200
          ? item.texto.slice(0, 200) + "..."
          : item.texto;

        tarjeta.appendChild(cab);
        tarjeta.appendChild(cuerpo);
        tarjeta.onclick = function () { irAPagina(item.pagina); };
        ui.resultados.appendChild(tarjeta);
      }
    } catch (error) {
      ui.barra.hidden = true;
      ui.estado.textContent = "Error: " + error.message;
    } finally {
      ocupado = false;
      ui.botonBuscar.disabled = false;
    }
  }

  ui.boton.onclick = function () {
    ui.panel.classList.toggle("abierto");
    if (ui.panel.classList.contains("abierto")) ui.caja.focus();
  };
  ui.cerrar.onclick = function () { ui.panel.classList.remove("abierto"); };
  ui.botonBuscar.onclick = buscar;
  ui.caja.onkeydown = function (e) {
    e.stopPropagation(); // que el visor no interprete las teclas como atajos
    if (e.key === "Enter") buscar();
  };

  // Al abrir otro documento, limpiar lo anterior
  app.eventBus.on("documentloaded", function () {
    ui.resultados.textContent = "";
    ui.barra.hidden = true;
    ui.estado.textContent = "Documento listo. Escribe una idea y busca.";
  });

  if (app.pdfDocument) {
    ui.estado.textContent = "Documento listo. Escribe una idea y busca.";
  }
})();