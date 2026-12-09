/* Copyright 2012 Mozilla Foundation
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
 *
 * MODIFIED by the ApexPDF Reader authors (2026): the view history is now
 * stored in IndexedDB (see web/apexpdf/db.js). The original implementation is
 * kept as LegacyViewHistory and used as a fallback. See CHANGELOG.md.
 */

import { ApexPdfDB, VIEW_FIELDS } from "./apexpdf/db.js";

const DEFAULT_VIEW_HISTORY_CACHE_SIZE = 20;
const FLUSH_DELAY_MS = 300;

/**
 * View History - This is a utility for saving various view parameters for
 *                recently opened files.
 *
 * The way that the view parameters are stored depends on how PDF.js is built,
 * for 'gulp <flag>' the following cases exist:
 *  - MOZCENTRAL        - uses sessionStorage.
 *  - GENERIC or CHROME - uses localStorage, if it is available.
 */
class LegacyViewHistory {
  constructor(fingerprint, cacheSize = DEFAULT_VIEW_HISTORY_CACHE_SIZE) {
    this._initializedPromise = this._readFromStorage().then(databaseStr => {
      const database = JSON.parse(databaseStr || "{}");
      let index = -1;
      if (!Array.isArray(database.files)) {
        database.files = [];
      } else {
        while (database.files.length >= cacheSize) {
          database.files.shift();
        }

        index = database.files.findIndex(
          branch => branch.fingerprint === fingerprint
        );
      }
      if (index === -1) {
        index = database.files.push({ fingerprint }) - 1;
      }
      this.file = database.files[index];
      this.database = database;
    });
  }

  async _writeToStorage() {
    const databaseStr = JSON.stringify(this.database);

    if (typeof PDFJSDev !== "undefined" && PDFJSDev.test("MOZCENTRAL")) {
      sessionStorage.setItem("pdfjs.history", databaseStr);
      return;
    }
    localStorage.setItem("pdfjs.history", databaseStr);
  }

  async _readFromStorage() {
    return typeof PDFJSDev !== "undefined" && PDFJSDev.test("MOZCENTRAL")
      ? sessionStorage.getItem("pdfjs.history")
      : localStorage.getItem("pdfjs.history");
  }

  async setMultiple(properties) {
    await this._initializedPromise;
    for (const name in properties) {
      this.file[name] = properties[name];
    }
    return this._writeToStorage();
  }

  async getMultiple(properties) {
    await this._initializedPromise;
    const values = Object.create(null);

    for (const name in properties) {
      const val = this.file[name];
      values[name] = val !== undefined ? val : properties[name];
    }
    return values;
  }
}

let activeHistory = null;
function flushActiveHistory() {
  activeHistory?.flush();
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushActiveHistory);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushActiveHistory();
    }
  });
}

/**
 * Same API as the original ViewHistory, backed by the `documents` store.
 * Writes are coalesced: scrolling fires many updates per second.
 */
class IndexedDBViewHistory {
  constructor(db, fingerprint) {
    this.db = db;
    this.fingerprint = fingerprint;
    this._pending = Object.create(null);
    this._timer = null;
    activeHistory = this;
  }

  flush() {
    clearTimeout(this._timer);
    this._timer = null;
    const patch = this._pending;
    this._pending = Object.create(null);
    return Object.keys(patch).length === 0
      ? Promise.resolve()
      : this.db.upsertDocument(this.fingerprint, patch);
  }

  async setMultiple(properties) {
    for (const name in properties) {
      const column = VIEW_FIELDS[name];
      if (column) {
        this._pending[column] = properties[name];
      }
    }
    this._timer ??= setTimeout(
      () => this.flush().catch(() => {}),
      FLUSH_DELAY_MS
    );
  }

  async getMultiple(properties) {
    const doc = (await this.db.getDocument(this.fingerprint)) ?? {};
    const values = Object.create(null);
    for (const name in properties) {
      const column = VIEW_FIELDS[name];
      let val;
      if (column) {
        val = column in this._pending ? this._pending[column] : doc[column];
      }
      values[name] = val !== undefined ? val : properties[name];
    }
    return values;
  }
}

class ViewHistory {
  constructor(fingerprint, cacheSize = DEFAULT_VIEW_HISTORY_CACHE_SIZE) {
    // Prefer IndexedDB; fall back to the original localStorage behaviour
    // when it is unavailable (e.g. some private-browsing modes).
    this._implPromise = ApexPdfDB.getShared().then(
      db => new IndexedDBViewHistory(db, fingerprint),
      () => new LegacyViewHistory(fingerprint, cacheSize)
    );
  }

  async setMultiple(properties) {
    return (await this._implPromise).setMultiple(properties);
  }

  async getMultiple(properties) {
    return (await this._implPromise).getMultiple(properties);
  }
}

export { ViewHistory };
