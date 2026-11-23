// Where this browser keeps its device key: IndexedDB, because it can store a CryptoKey object
// whose private half is non-extractable (localStorage could only hold text, so the page would have
// to be able to read the key). Kept behind a tiny interface so tests use an in-memory fake.

export interface StoredDevice {
  /** The ECDSA P-256 pair. The private key can sign but the page can never read it. */
  key: CryptoKeyPair;
  /** Null while a pairing request waits for the PC's approval. */
  deviceId: string | null;
}

export interface DeviceStorage {
  load(): Promise<StoredDevice | null>;
  save(device: StoredDevice): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = "ledger-device";
const STORE_NAME = "device";
const RECORD_KEY = "current";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE_NAME);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("Could not open the device key store."));
  });
}

/** Runs one request against the store and closes the database once it settles. */
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("The device key store failed."));
    });
  } finally {
    db.close();
  }
}

export const indexedDbDeviceStorage: DeviceStorage = {
  async load() {
    const stored = await withStore<StoredDevice | undefined>("readonly", (store) => store.get(RECORD_KEY));
    return stored ?? null;
  },
  async save(device) {
    await withStore("readwrite", (store) => store.put(device, RECORD_KEY));
  },
  async clear() {
    await withStore("readwrite", (store) => store.delete(RECORD_KEY));
  },
};
