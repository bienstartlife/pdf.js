/* ApexPDF Reader - modified version of PDF.js.
 * Original work: Copyright Mozilla Foundation and PDF.js contributors.
 * Modifications: Copyright 2026 ApexPDF Reader authors.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * ApexPDF Reader - bookmarks with notes, reading progress and statistics.
 *
 * UI and reading-session tracking on top of web/apexpdf/db.js (IndexedDB).
 * Independent from the face-lock, gesture and library code of the project.
 */

import { ApexPdfDB } from "./db.js";
import { PDFViewerApplication } from "../app.js";

const HEARTBEAT_MS = 30000;

const TEXTS = Object.freeze({
  title: "Marcadores y progreso",
  bookmarks: "Marcadores",
  progress: "Progreso",
  tags: "Etiquetas",
  noTags: "Este documento aún no tiene etiquetas.",
  noDocumentTags: "Abre un PDF para asignarle etiquetas.",
  addTag: "Agregar etiqueta",
  tagPlaceholder: "Escribe una etiqueta (máx. 30 letras)…",
  close: "Cerrar",
  noDocument: "Abre un PDF para crear marcadores.",
  noBookmarks: "Este documento aún no tiene marcadores.",
  noProgress: "Aún no hay documentos leídos.",
  addBookmark: "Guardar marcador en esta página",
  notePlaceholder: "Nota opcional…",
  go: "Ir",
  delete: "Eliminar",
  resume: "Continuar",
  reopenHint:
    "Este archivo es local: selecciona el mismo PDF y continuará en la página ",
});

const state = {
  db: null,
  fingerprint: null,
  session: null,
  tab: "bookmarks",
  dialog: null,
};

/** Tiny DOM builder. Text is always inserted as text nodes (no innerHTML). */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") {
      el.className = value;
    } else if (key.startsWith("on")) {
      el.addEventListener(key.slice(2), value);
    } else if (value !== false && value !== null && value !== undefined) {
      el.setAttribute(key, value === true ? "" : value);
    }
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined) {
      el.append(child);
    }
  }
  return el;
}

function formatDuration(sec) {
  if (sec < 60) {
    return "menos de 1 min";
  }
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  return hours ? `${hours} h ${minutes} min` : `${minutes} min`;
}

function formatDate(ms) {
  return new Date(ms).toLocaleString("es", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

function currentTitle() {
  const app = PDFViewerApplication;
  try {
    return app._docTitle || app._docFilename || null;
  } catch {
    return app._docFilename || null;
  }
}

function persistentUrl() {
  const { url } = PDFViewerApplication;
  return url && !/^(?:blob|data):/.test(url) ? url : null;
}

// ------------------------------------------------------ reading session --
function tick() {
  const s = state.session;
  if (!s || !state.db) {
    return Promise.resolve();
  }
  const now = Date.now();
  if (s.lastTick) {
    s.activeMs += now - s.lastTick;
    s.lastTick = now;
  }
  return state.db
    .updateSession(s.id, {
      durationSec: Math.round(s.activeMs / 1000),
      maxPage: s.maxPage,
    })
    .catch(() => {});
}

async function endSession() {
  await tick();
  state.session = null;
}

async function onDocumentLoaded() {
  const app = PDFViewerApplication;
  const fingerprint = app.pdfDocument?.fingerprints?.[0];
  if (!state.db || !fingerprint) {
    return;
  }
  await endSession();
  state.fingerprint = fingerprint;
  await state.db.registerOpen(fingerprint, {
    title: currentTitle(),
    url: persistentUrl(),
    numPages: app.pagesCount,
  });
  state.session = {
    id: await state.db.startSession(fingerprint),
    maxPage: app.page || 1,
    activeMs: 0,
    lastTick: document.visibilityState === "visible" ? Date.now() : null,
  };
  if (state.dialog?.open) {
    render();
  }
}

function onMetadataLoaded() {
  const title = currentTitle();
  if (state.db && state.fingerprint && title) {
    state.db.upsertDocument(state.fingerprint, { title }).catch(() => {});
  }
}

// -------------------------------------------------------------- dialog --
function buildDialog() {
  const tabButton = (id, label) =>
    h(
      "button",
      {
        type: "button",
        role: "tab",
        "data-tab": id,
        onclick: () => {
          state.tab = id;
          render();
        },
      },
      label
    );
  const dialog = h(
    "dialog",
    {
      class: "apexpdfDialog",
      id: "apexpdfDialog",
      "aria-labelledby": "apexpdfDialogTitle",
    },
    h(
      "header",
      {},
      h("h2", { id: "apexpdfDialogTitle" }, TEXTS.title),
      h(
        "button",
        {
          type: "button",
          class: "apexpdfClose",
          onclick: () => dialog.close(),
        },
        TEXTS.close
      )
    ),
    h(
      "div",
      { class: "apexpdfTabs", role: "tablist" },
      tabButton("bookmarks", TEXTS.bookmarks),
      tabButton("tags", TEXTS.tags),
      tabButton("progress", TEXTS.progress)
    ),
    h("div", { class: "apexpdfStats", id: "apexpdfStats" }),
    h("section", { class: "apexpdfBody", id: "apexpdfBody" })
  );
  document.getElementById("dialogContainer").append(dialog);
  return dialog;
}

function openDialog(tab) {
  state.dialog ??= buildDialog();
  state.tab = tab;
  if (!state.dialog.open) {
    state.dialog.showModal();
  }
  render();
}

async function render() {
  const dialog = state.dialog;
  for (const button of dialog.querySelectorAll("[role=tab]")) {
    button.setAttribute(
      "aria-selected",
      String(button.dataset.tab === state.tab)
    );
  }
  const body = dialog.querySelector("#apexpdfBody");
  const stats = dialog.querySelector("#apexpdfStats");
  if (!state.db) {
    stats.replaceChildren();
    body.replaceChildren(
      h(
        "p",
        { class: "apexpdfEmpty" },
        "El almacenamiento local (IndexedDB) no está disponible en este navegador."
      )
    );
    return;
  }
  const data = await state.db.getStats();
  stats.textContent =
    `${data.documents} documentos · ${data.bookmarks} marcadores · ` +
    `lectura total: ${formatDuration(data.totalSec)} · hoy: ${formatDuration(data.todaySec)}`;
  if (state.tab === "progress") {
    await renderProgress(body);
  } else if (state.tab === "tags") {
    await renderTags(body);
  } else {
    await renderBookmarks(body);
  }
}

// ------------------------------------------------------------ progress --
async function renderProgress(body) {
  const docs = await state.db.listLibrary();
  if (docs.length === 0) {
    body.replaceChildren(h("p", { class: "apexpdfEmpty" }, TEXTS.noProgress));
    return;
  }
  body.replaceChildren(
    h("ul", { class: "apexpdfList" }, docs.map(progressItem)),
    h("p", { class: "apexpdfHint", id: "apexpdfHint" })
  );
}

function progressItem(doc) {
  const title = doc.title || `Documento ${doc.fingerprint.slice(0, 8)}`;
  const percent =
    doc.num_pages && doc.last_page
      ? Math.min(100, Math.round((doc.last_page / doc.num_pages) * 100))
      : 0;
  const pages = doc.num_pages
    ? `Pág. ${doc.last_page || 1} de ${doc.num_pages} · ${percent} %`
    : "Sin leer";
  return h(
    "li",
    { class: "apexpdfItem" },
    h(
      "div",
      { class: "apexpdfInfo" },
      h("strong", {}, title),
      h("progress", { max: 100, value: percent, "aria-label": pages }),
      h("span", { class: "apexpdfMeta" }, pages),
      h(
        "span",
        { class: "apexpdfMeta" },
        `Última lectura: ${formatDate(doc.last_opened_at)}`
      )
    ),
    h(
      "div",
      { class: "apexpdfActions" },
      h(
        "button",
        {
          type: "button",
          class: "apexpdfPrimary",
          onclick: () => resumeDocument(doc),
        },
        TEXTS.resume
      )
    )
  );
}

function resumeDocument(doc) {
  const app = PDFViewerApplication;
  if (doc.url) {
    state.dialog.close();
    app.open({ url: doc.url }).catch(() => {});
    return;
  }
  // Local files cannot be reopened by the browser: ask for the same file.
  // Its fingerprint will match and the last page is restored automatically.
  state.dialog.querySelector("#apexpdfHint").textContent =
    `${TEXTS.reopenHint}${doc.last_page || 1}.`;
  app.eventBus.dispatch("openfile", { source: window });
}

// ----------------------------------------------------------- bookmarks --
async function renderBookmarks(body) {
  if (!state.fingerprint) {
    body.replaceChildren(h("p", { class: "apexpdfEmpty" }, TEXTS.noDocument));
    return;
  }
  const fingerprint = state.fingerprint;
  const app = PDFViewerApplication;
  const note = h("textarea", {
    class: "apexpdfNote",
    rows: 2,
    maxlength: 300,
    placeholder: TEXTS.notePlaceholder,
    "aria-label": TEXTS.notePlaceholder,
  });
  const add = h(
    "button",
    {
      type: "button",
      class: "apexpdfPrimary",
      onclick: async () => {
        await state.db.addBookmark(fingerprint, app.page, note.value);
        render();
      },
    },
    `${TEXTS.addBookmark} (${app.page})`
  );
  const items = await state.db.listBookmarks(fingerprint);
  const list = h(
    "ul",
    { class: "apexpdfList" },
    items.length === 0
      ? h("li", { class: "apexpdfEmpty" }, TEXTS.noBookmarks)
      : items.map(item =>
          h(
            "li",
            { class: "apexpdfItem" },
            h(
              "div",
              { class: "apexpdfInfo" },
              h("strong", {}, `Página ${item.page}`),
              h("span", { class: "apexpdfMeta" }, item.note || "(sin nota)"),
              h("span", { class: "apexpdfMeta" }, formatDate(item.created_at))
            ),
            h(
              "div",
              { class: "apexpdfActions" },
              h(
                "button",
                {
                  type: "button",
                  class: "apexpdfPrimary",
                  onclick: () => {
                    state.dialog.close();
                    app.page = item.page;
                  },
                },
                TEXTS.go
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "apexpdfSecondary",
                  onclick: async () => {
                    await state.db.deleteBookmark(item.id);
                    render();
                  },
                },
                TEXTS.delete
              )
            )
          )
        )
  );
  body.replaceChildren(h("div", { class: "apexpdfForm" }, note, add), list);
}

// ---------------------------------------------------------------- tags --
async function renderTags(body) {
  if (!state.fingerprint) {
    body.replaceChildren(
      h("p", { class: "apexpdfEmpty" }, TEXTS.noDocumentTags)
    );
    return;
  }
  const fingerprint = state.fingerprint;
  const library = await state.db.listLibrary();
  const current = library.find(doc => doc.fingerprint === fingerprint)?.tags ?? [];

  const save = async names => {
    await state.db.setDocumentTags(fingerprint, names);
    render();
  };
  const input = h("input", {
    type: "text",
    class: "apexpdfSearch",
    maxlength: 30,
    placeholder: TEXTS.tagPlaceholder,
    "aria-label": TEXTS.tagPlaceholder,
    onkeydown: evt => {
      // Keep the viewer from using the typed keys as shortcuts.
      evt.stopPropagation();
      if (evt.key === "Enter") {
        evt.preventDefault();
        addTag();
      }
    },
  });
  const addTag = () => {
    const name = input.value.trim();
    if (name) {
      save([...current, name]);
    }
  };
  const add = h(
    "button",
    { type: "button", class: "apexpdfPrimary", onclick: addTag },
    TEXTS.addTag
  );
  const list = h(
    "ul",
    { class: "apexpdfList" },
    current.length === 0
      ? h("li", { class: "apexpdfEmpty" }, TEXTS.noTags)
      : current.map(name =>
          h(
            "li",
            { class: "apexpdfItem" },
            h(
              "div",
              { class: "apexpdfInfo" },
              h("span", { class: "apexpdfChip" }, name)
            ),
            h(
              "div",
              { class: "apexpdfActions" },
              h(
                "button",
                {
                  type: "button",
                  class: "apexpdfSecondary",
                  onclick: () => save(current.filter(tag => tag !== name)),
                },
                TEXTS.delete
              )
            )
          )
        )
  );
  body.replaceChildren(h("div", { class: "apexpdfForm" }, input, add), list);
}

// ---------------------------------------------------------------- init --
async function init() {
  document
    .getElementById("apexpdfBookmarkButton")
    ?.addEventListener("click", () => openDialog("bookmarks"));
  document
    .getElementById("apexpdfProgressButton")
    ?.addEventListener("click", () => openDialog("progress"));

  try {
    state.db = await ApexPdfDB.getShared();
  } catch (ex) {
    console.warn("ApexPDF: database unavailable.", ex);
  }

  await PDFViewerApplication.initializedPromise;
  const { eventBus } = PDFViewerApplication;
  eventBus.on("documentloaded", onDocumentLoaded);
  eventBus.on("metadataloaded", onMetadataLoaded);
  eventBus.on("pagechanging", ({ pageNumber }) => {
    if (state.session) {
      state.session.maxPage = Math.max(state.session.maxPage, pageNumber);
    }
  });

  // Reading time only counts while the tab is visible.
  document.addEventListener("visibilitychange", () => {
    const s = state.session;
    if (!s) {
      return;
    }
    if (document.visibilityState === "hidden") {
      tick();
      s.lastTick = null;
    } else {
      s.lastTick = Date.now();
    }
  });
  window.addEventListener("pagehide", tick);
  setInterval(tick, HEARTBEAT_MS);
}

init();
