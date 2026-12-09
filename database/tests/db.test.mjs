// Run: npm install --no-save fake-indexeddb && node database/tests/db.test.mjs
// eslint-disable-next-line import/no-unresolved
import "fake-indexeddb/auto";
import { ApexPdfDB, DB_VERSION } from "../../web/apexpdf/db.js";
import assert from "node:assert/strict";

// Simulated localStorage with legacy PDF.js data
const legacy = {
  files: [
    {
      fingerprint: "AAA",
      page: 7,
      zoom: "page-width",
      scrollLeft: "0",
      scrollTop: "120",
      rotation: 90,
      sidebarView: 1,
    },
    { fingerprint: "BBB", page: 2 },
    { nofp: true },
  ],
};
const storage = {
  getItem: k => (k === "pdfjs.history" ? JSON.stringify(legacy) : null),
};

const db = await ApexPdfDB.open(globalThis.indexedDB, "t1");
assert.equal(DB_VERSION, 1);

// 1. migration (non destructive, idempotent)
assert.equal(await db.migrateLegacyHistory(storage), 2);
assert.equal(await db.migrateLegacyHistory(storage), 0);
const a = await db.getDocument("AAA");
assert.equal(a.last_page, 7);
assert.equal(a.zoom, "page-width");
assert.equal(a.rotation, 90);
assert.equal(a.sidebar_view, 1);
console.log("OK migración legacy");

// 2. registerOpen + upsert merge
await db.registerOpen("AAA", {
  title: "Manual",
  url: "https://x.org/a.pdf",
  numPages: 20,
});
await db.registerOpen("AAA", { title: "", url: undefined, numPages: 20 });
const a2 = await db.getDocument("AAA");
assert.equal(a2.title, "Manual");
assert.equal(a2.times_opened, 2);
assert.equal(a2.last_page, 7);
assert.equal(a2.url, "https://x.org/a.pdf");
console.log("OK registerOpen/merge");

// 3. favorites
assert.equal(await db.toggleFavorite("AAA"), true);
assert.equal(await db.toggleFavorite("AAA"), false);

// 4. tags (normalización, reemplazo, limpieza de huérfanas)
assert.deepEqual(
  await db.setDocumentTags("AAA", [" Examen ", "examen", "Redes", ""]),
  ["examen", "redes"]
);
await db.setDocumentTags("BBB", ["redes"]);
await db.setDocumentTags("AAA", ["examen"]);
const lib = await db.listLibrary();
assert.deepEqual(lib.find(d => d.fingerprint === "AAA").tags, ["examen"]);
assert.deepEqual(lib.find(d => d.fingerprint === "BBB").tags, ["redes"]);
assert.equal(lib[0].fingerprint, "AAA"); // más reciente primero
console.log("OK etiquetas/biblioteca");

// 5. bookmarks
const b1 = await db.addBookmark("AAA", 9, " importante ");
await db.addBookmark("AAA", 3, "");
const bms = await db.listBookmarks("AAA");
assert.deepEqual(
  bms.map(b => b.page),
  [3, 9]
);
assert.equal(bms[1].note, "importante");
await db.deleteBookmark(b1.id);
assert.equal((await db.listBookmarks("AAA")).length, 1);
console.log("OK marcadores");

// 6. sessions + stats
const s = await db.startSession("AAA");
await db.updateSession(s, { durationSec: 125, maxPage: 11 });
await db.updateSession(s, { durationSec: 130, maxPage: 8 });
const st = await db.getStats();
assert.equal(st.documents, 2);
assert.equal(st.totalSec, 130);
assert.equal(st.todaySec, 130);
assert.equal(st.bookmarks, 1);
console.log("OK sesiones/estadísticas");

// 7. cascade delete
await db.deleteDocument("AAA");
assert.equal(await db.getDocument("AAA"), null);
assert.equal((await db.listBookmarks("AAA")).length, 0);
assert.equal((await db.getStats()).sessions, 0);
assert.equal((await db.listLibrary()).length, 1);
console.log("OK borrado en cascada");

// 8. reabrir (persistencia + sin re-migrar)
db.close();
const db2 = await ApexPdfDB.open(globalThis.indexedDB, "t1");
assert.equal(await db2.migrateLegacyHistory(storage), 0);
assert.equal((await db2.getDocument("BBB")).last_page, 2);
console.log("OK persistencia\nTODAS LAS PRUEBAS PASARON");
