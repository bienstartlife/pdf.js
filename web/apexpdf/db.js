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
 * Persistence layer of ApexPDF Reader (IndexedDB).
 *
 * It replaces the single JSON blob that PDF.js kept in
 * `localStorage["pdfjs.history"]` by a relational design (see
 * database/apexpdf_schema.sql for the equivalent SQL model).
 *
 * Schema changes are made ONLY by appending a function to MIGRATIONS and
 * raising DB_VERSION: that is the creation/update script of the database.
 */

const DB_NAME = "apexpdf";
const LEGACY_HISTORY_KEY = "pdfjs.history";
const LEGACY_FLAG = "legacy_history_migrated";
const MAX_TAG_LENGTH = 30;

// Names used by PDF.js' view history -> columns of the `documents` store.
const VIEW_FIELDS = Object.freeze({
  page: "last_page",
  zoom: "zoom",
  scrollLeft: "scroll_left",
  scrollTop: "scroll_top",
  rotation: "rotation",
  sidebarView: "sidebar_view",
  scrollMode: "scroll_mode",
  spreadMode: "spread_mode",
});

const MIGRATIONS = [
  // Version 1: initial schema.
  db => {
    const documents = db.createObjectStore("documents", {
      keyPath: "fingerprint",
    });
    documents.createIndex("last_opened_at", "last_opened_at");
    documents.createIndex("is_favorite", "is_favorite");

    const bookmarks = db.createObjectStore("bookmarks", {
      keyPath: "id",
      autoIncrement: true,
    });
    bookmarks.createIndex("fingerprint", "fingerprint");

    const tags = db.createObjectStore("tags", {
      keyPath: "id",
      autoIncrement: true,
    });
    tags.createIndex("name", "name", { unique: true });

    const documentTags = db.createObjectStore("document_tags", {
      keyPath: ["fingerprint", "tag_id"],
    });
    documentTags.createIndex("fingerprint", "fingerprint");
    documentTags.createIndex("tag_id", "tag_id");

    const sessions = db.createObjectStore("reading_sessions", {
      keyPath: "id",
      autoIncrement: true,
    });
    sessions.createIndex("fingerprint", "fingerprint");
    sessions.createIndex("started_at", "started_at");

    db.createObjectStore("settings", { keyPath: "key" });
  },
];
const DB_VERSION = MIGRATIONS.length;

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });
}

function normalizeTags(names) {
  const seen = new Set();
  for (const raw of names) {
    const name = String(raw).trim().toLowerCase().slice(0, MAX_TAG_LENGTH);
    if (name) {
      seen.add(name);
    }
  }
  return [...seen];
}

class ApexPdfDB {
  static _shared = null;

  constructor(db) {
    this.db = db;
  }

  static open(factory = globalThis.indexedDB, name = DB_NAME) {
    if (!factory) {
      return Promise.reject(new Error("IndexedDB is not available."));
    }
    return new Promise((resolve, reject) => {
      const req = factory.open(name, DB_VERSION);
      req.onupgradeneeded = evt => {
        const db = req.result;
        for (let v = evt.oldVersion; v < DB_VERSION; v++) {
          MIGRATIONS[v](db, req.transaction);
        }
      };
      req.onsuccess = () => resolve(new ApexPdfDB(req.result));
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("Database upgrade is blocked."));
    });
  }

  /** Shared instance for the whole viewer (opens and imports legacy data). */
  static getShared() {
    this._shared ??= ApexPdfDB.open().then(async instance => {
      try {
        await instance.migrateLegacyHistory();
      } catch (ex) {
        console.warn("ApexPDF: legacy history was not migrated.", ex);
      }
      return instance;
    });
    return this._shared;
  }

  close() {
    this.db.close();
  }

  // ---------------------------------------------------------- documents --
  async getDocument(fingerprint) {
    const tx = this.db.transaction("documents");
    return (
      (await request(tx.objectStore("documents").get(fingerprint))) ?? null
    );
  }

  /**
   * Creates or updates a document in ONE transaction.
   * @param {string} fingerprint
   * @param {object | function(object): object} patch - fields to merge, or a
   *   function receiving the current record and returning the fields.
   */
  async upsertDocument(fingerprint, patch) {
    const tx = this.db.transaction("documents", "readwrite");
    const store = tx.objectStore("documents");
    const current = await request(store.get(fingerprint));
    const now = Date.now();
    const base = current ?? {
      fingerprint,
      title: null,
      url: null,
      num_pages: null,
      first_opened_at: now,
      last_opened_at: now,
      times_opened: 0,
      is_favorite: 0,
    };
    const changes = typeof patch === "function" ? patch(base) : patch;
    const merged = { ...base, ...changes, fingerprint };
    store.put(merged);
    await transactionDone(tx);
    return merged;
  }

  /** Called every time a PDF is opened. */
  registerOpen(fingerprint, { title, url, numPages }) {
    return this.upsertDocument(fingerprint, doc => ({
      title: title || doc.title,
      url: url ?? doc.url,
      num_pages: numPages ?? doc.num_pages,
      last_opened_at: Date.now(),
      times_opened: (doc.times_opened || 0) + 1,
    }));
  }

  async toggleFavorite(fingerprint) {
    const doc = await this.upsertDocument(fingerprint, d => ({
      is_favorite: d.is_favorite ? 0 : 1,
    }));
    return !!doc.is_favorite;
  }

  /** Library listing (most recent first) with the tags of each document. */
  async listLibrary() {
    const tx = this.db.transaction(["documents", "document_tags", "tags"]);
    const [docs, links, tags] = await Promise.all([
      request(tx.objectStore("documents").getAll()),
      request(tx.objectStore("document_tags").getAll()),
      request(tx.objectStore("tags").getAll()),
    ]);
    const tagName = new Map(tags.map(t => [t.id, t.name]));
    const byDoc = new Map();
    for (const { fingerprint, tag_id } of links) {
      if (!byDoc.has(fingerprint)) {
        byDoc.set(fingerprint, []);
      }
      byDoc.get(fingerprint).push(tagName.get(tag_id));
    }
    return docs
      .map(doc => ({ ...doc, tags: (byDoc.get(doc.fingerprint) ?? []).sort() }))
      .sort((a, b) => b.last_opened_at - a.last_opened_at);
  }

  /** Removes a document and everything that depends on it (cascade). */
  async deleteDocument(fingerprint) {
    const tx = this.db.transaction(
      ["documents", "bookmarks", "document_tags", "reading_sessions"],
      "readwrite"
    );
    const range = IDBKeyRange.only(fingerprint);
    tx.objectStore("documents").delete(fingerprint);
    for (const name of ["bookmarks", "document_tags", "reading_sessions"]) {
      const store = tx.objectStore(name);
      const keys = await request(store.index("fingerprint").getAllKeys(range));
      for (const key of keys) {
        store.delete(key);
      }
    }
    await transactionDone(tx);
  }

  // ---------------------------------------------------------- bookmarks --
  async addBookmark(fingerprint, page, note = "") {
    const tx = this.db.transaction("bookmarks", "readwrite");
    const record = {
      fingerprint,
      page,
      note: String(note).trim(),
      created_at: Date.now(),
    };
    record.id = await request(tx.objectStore("bookmarks").add(record));
    await transactionDone(tx);
    return record;
  }

  async listBookmarks(fingerprint) {
    const tx = this.db.transaction("bookmarks");
    const all = await request(
      tx.objectStore("bookmarks").index("fingerprint").getAll(fingerprint)
    );
    return all.sort((a, b) => a.page - b.page || a.created_at - b.created_at);
  }

  async deleteBookmark(id) {
    const tx = this.db.transaction("bookmarks", "readwrite");
    tx.objectStore("bookmarks").delete(id);
    await transactionDone(tx);
  }

  // --------------------------------------------------------------- tags --
  /** Replaces the tags of a document. Returns the normalized names. */
  async setDocumentTags(fingerprint, names) {
    const clean = normalizeTags(names);
    const tx = this.db.transaction(["tags", "document_tags"], "readwrite");
    const tags = tx.objectStore("tags");
    const links = tx.objectStore("document_tags");

    const ids = [];
    for (const name of clean) {
      const existing = await request(tags.index("name").get(name));
      ids.push(existing ? existing.id : await request(tags.add({ name })));
    }
    const old = await request(
      links.index("fingerprint").getAllKeys(IDBKeyRange.only(fingerprint))
    );
    for (const key of old) {
      links.delete(key);
    }
    for (const tag_id of ids) {
      links.put({ fingerprint, tag_id });
    }

    // Remove tags that no document uses anymore.
    const used = new Set(
      (await request(links.getAll())).map(link => link.tag_id)
    );
    for (const tag of await request(tags.getAll())) {
      if (!used.has(tag.id) && !ids.includes(tag.id)) {
        tags.delete(tag.id);
      }
    }
    await transactionDone(tx);
    return clean;
  }

  // ----------------------------------------------------------- sessions --
  async startSession(fingerprint) {
    const now = Date.now();
    const tx = this.db.transaction("reading_sessions", "readwrite");
    const id = await request(
      tx.objectStore("reading_sessions").add({
        fingerprint,
        started_at: now,
        ended_at: now,
        duration_sec: 0,
        max_page: 0,
      })
    );
    await transactionDone(tx);
    return id;
  }

  async updateSession(id, { durationSec, maxPage }) {
    const tx = this.db.transaction("reading_sessions", "readwrite");
    const store = tx.objectStore("reading_sessions");
    const session = await request(store.get(id));
    if (session) {
      store.put({
        ...session,
        ended_at: Date.now(),
        duration_sec: durationSec,
        max_page: Math.max(session.max_page, maxPage),
      });
    }
    await transactionDone(tx);
  }

  async getStats() {
    const tx = this.db.transaction([
      "documents",
      "bookmarks",
      "reading_sessions",
    ]);
    const [documents, bookmarks, sessions] = await Promise.all([
      request(tx.objectStore("documents").count()),
      request(tx.objectStore("bookmarks").count()),
      request(tx.objectStore("reading_sessions").getAll()),
    ]);
    const midnight = new Date().setHours(0, 0, 0, 0);
    let totalSec = 0;
    let todaySec = 0;
    for (const s of sessions) {
      totalSec += s.duration_sec;
      if (s.started_at >= midnight) {
        todaySec += s.duration_sec;
      }
    }
    return {
      documents,
      bookmarks,
      sessions: sessions.length,
      totalSec,
      todaySec,
    };
  }

  // ----------------------------------------------------------- settings --
  async getSetting(key) {
    const tx = this.db.transaction("settings");
    return (await request(tx.objectStore("settings").get(key)))?.value ?? null;
  }

  async setSetting(key, value) {
    const tx = this.db.transaction("settings", "readwrite");
    tx.objectStore("settings").put({ key, value });
    await transactionDone(tx);
  }

  // ---------------------------------------------------------- migration --
  /**
   * One-time, NON destructive import of the history that the original
   * PDF.js stored in localStorage. The original key is left untouched.
   * @returns {Promise<number>} number of documents imported.
   */
  async migrateLegacyHistory(storage = globalThis.localStorage) {
    if (await this.getSetting(LEGACY_FLAG)) {
      return 0;
    }
    let files = [];
    try {
      files = JSON.parse(storage?.getItem(LEGACY_HISTORY_KEY) || "{}").files;
    } catch {
      // Corrupt legacy data: nothing to import.
    }
    let imported = 0;
    for (const entry of Array.isArray(files) ? files : []) {
      if (!entry?.fingerprint) {
        continue;
      }
      const view = {};
      for (const [legacyName, column] of Object.entries(VIEW_FIELDS)) {
        if (entry[legacyName] !== undefined) {
          view[column] = entry[legacyName];
        }
      }
      // Never overwrite data that already exists in the new database.
      await this.upsertDocument(entry.fingerprint, doc =>
        doc.times_opened ? {} : view
      );
      imported++;
    }
    await this.setSetting(LEGACY_FLAG, true);
    return imported;
  }
}

export { ApexPdfDB, DB_VERSION, MIGRATIONS, VIEW_FIELDS };
