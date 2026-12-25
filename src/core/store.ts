/** Keeps the project and its files in this browser, so closing the tab loses nothing. */
import type { Asset } from "./model";
import type { History } from "./model";
export interface Saved {
  history: History;
  assets: Record<string, Asset>;
}
const db = () =>
  new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open("editor", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("files");
      r.result.createObjectStore("project");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
async function tx<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode),
      r = f(t.objectStore(store));
    t.oncomplete = () => {
      d.close();
      ok(r.result);
    };
    t.onerror = t.onabort = () => {
      d.close();
      no(t.error ?? r.error);
    };
  });
}
export const saveFile = (id: string, file: Blob) => tx("files", "readwrite", (s) => s.put(file, id));
export const loadFile = (id: string) => tx<Blob | undefined>("files", "readonly", (s) => s.get(id));
export const saveProject = (p: Saved) =>
  tx("project", "readwrite", (s) =>
    s.put(
      { ...p, history: { ...p.history, past: p.history.past.slice(-60), next: p.history.next.slice(0, 20) } },
      "now",
    ),
  );
export const loadProject = () => tx<Saved | undefined>("project", "readonly", (s) => s.get("now"));
export async function wipe() {
  await tx("files", "readwrite", (s) => s.clear());
  await tx("project", "readwrite", (s) => s.clear());
}
