import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./client";
import { DEVICE_HEADER, NotPairedError, base32, base64Url, createDeviceAuth } from "./deviceAuth";
import type { DeviceStorage, StoredDevice } from "./deviceStorage";

// 0x04 || x || y, the shape `exportKey("raw")` gives for a P-256 public key. Its short code was
// worked out separately with Python's hashlib and base64 (see the wiki's "Device pairing").
const RAW_KEY = new Uint8Array([4, ...Array.from({ length: 64 }, (_, i) => i + 1)]).buffer;
const RAW_KEY_SHORT_CODE = "B3J2NK";
const SIGNATURE = new Uint8Array(Array.from({ length: 64 }, (_, i) => i)).buffer;
const SIGNATURE_B64URL =
  "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0-Pw";

const PUBLIC_KEY = { type: "public" } as CryptoKey;
const PRIVATE_KEY = { type: "private" } as CryptoKey;
const PAIR = { publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY } as CryptoKeyPair;

function fakeSubtle() {
  return {
    generateKey: vi.fn(async () => PAIR),
    exportKey: vi.fn(async (format: string) =>
      format === "jwk"
        ? { kty: "EC", crv: "P-256", x: "xx", y: "yy", ext: true, key_ops: ["verify"] }
        : RAW_KEY,
    ),
    digest: vi.fn((algorithm: string, data: ArrayBuffer) => webcrypto.subtle.digest(algorithm, data)),
    sign: vi.fn(async () => SIGNATURE),
  };
}

function memoryStorage(initial: StoredDevice | null = null) {
  let stored = initial;
  const storage: DeviceStorage = {
    load: async () => stored,
    save: async (device) => {
      stored = device;
    },
    clear: async () => {
      stored = null;
    },
  };
  return { storage, current: () => stored };
}

type Handler = (path: string, init: RequestInit | undefined) => unknown;

function build(options: { stored?: StoredDevice | null; handler: Handler; now?: () => number }) {
  const subtle = fakeSubtle();
  const store = memoryStorage(options.stored ?? null);
  const request = vi.fn(async (path: string, init?: RequestInit) => {
    const result = options.handler(path, init);
    if (result instanceof Error) throw result;
    return result;
  });
  const auth = createDeviceAuth({
    storage: store.storage,
    request: request as never,
    subtle: () => subtle as unknown as SubtleCrypto,
    now: options.now ?? (() => 1000),
    wait: async () => {},
  });
  return { auth, subtle, store, request };
}

const PAIRED: StoredDevice = { key: PAIR, deviceId: "dev1" };

function headerOf(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get(DEVICE_HEADER);
}

/** A server that hands out `cred-N` credentials, each valid for `lifetime` seconds from `at`. */
function provingServer(at: () => number, lifetime = 3600) {
  let issued = 0;
  const calls: string[] = [];
  const handler: Handler = (path, init) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/api/devices/challenge") return { nonce: "nonce-abc", expires_at: at() + 60 };
    if (path === "/api/devices/proof") {
      issued += 1;
      return { credential: `cred-${issued}`, expires_at: at() + lifetime };
    }
    if (path === "/api/terminals") return { sessions: [] };
    return new ApiError(404, "unexpected");
  };
  return { handler, calls };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("encoding helpers", () => {
  it("base32 matches the RFC 4648 test vectors", () => {
    const encode = (text: string) => base32(new TextEncoder().encode(text).buffer as ArrayBuffer);
    expect(encode("f")).toBe("MY");
    expect(encode("fo")).toBe("MZXQ");
    expect(encode("foobar")).toBe("MZXW6YTBOI");
  });

  it("base64Url has no padding and uses the URL alphabet", () => {
    expect(base64Url(SIGNATURE)).toBe(SIGNATURE_B64URL);
  });
});

describe("pairing", () => {
  it("makes a non-extractable key and sends only the public JWK members", async () => {
    const { auth, subtle, request } = build({
      handler: () => ({ id: "req1", name: "Phone", short_code: RAW_KEY_SHORT_CODE, status: "pending", device_id: null }),
    });

    await auth.requestPairing("Phone");

    expect(subtle.generateKey).toHaveBeenCalledWith({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    const [path, init] = request.mock.calls[0];
    expect(path).toBe("/api/devices/pair-requests");
    expect(JSON.parse(String(init?.body))).toEqual({
      name: "Phone",
      public_key_jwk: { kty: "EC", crv: "P-256", x: "xx", y: "yy" },
    });
  });

  it("works out the short code from its own public key and keeps the key until approval", async () => {
    const { auth, store } = build({
      handler: () => ({ id: "req1", name: "Phone", short_code: "ZZZZZZ", status: "pending", device_id: null }),
    });

    const pairing = await auth.requestPairing("Phone");

    expect(pairing).toEqual({ id: "req1", shortCode: RAW_KEY_SHORT_CODE });
    expect(store.current()).toEqual({ key: PAIR, deviceId: null });
  });

  it("polls until approved, then stores the device id beside the key", async () => {
    const answers = ["pending", "pending", "approved"];
    const { auth, store, request } = build({
      stored: { key: PAIR, deviceId: null },
      handler: () => {
        const status = answers.shift();
        return { id: "req1", name: "Phone", short_code: "X", status, device_id: status === "approved" ? "dev9" : null };
      },
    });

    expect(await auth.waitForApproval("req1")).toBe("approved");

    expect(request).toHaveBeenCalledTimes(3);
    expect(store.current()).toEqual({ key: PAIR, deviceId: "dev9" });
  });

  it("reports a rejected request without storing a device id", async () => {
    const { auth, store } = build({
      stored: { key: PAIR, deviceId: null },
      handler: () => ({ id: "req1", name: "Phone", short_code: "X", status: "rejected", device_id: null }),
    });

    expect(await auth.waitForApproval("req1")).toBe("rejected");
    expect(store.current()?.deviceId).toBeNull();
  });

  it("reports an expired request when the server no longer knows it", async () => {
    const { auth } = build({ stored: { key: PAIR, deviceId: null }, handler: () => new ApiError(404, "gone") });

    expect(await auth.waitForApproval("req1")).toBe("expired");
  });
});

describe("terminal requests", () => {
  it("sends no device header and no proof when this device isn't paired (the PC)", async () => {
    const server = provingServer(() => 1000);
    const { auth, request } = build({ handler: server.handler });

    await auth.terminalFetch("/api/terminals");

    expect(server.calls).toEqual(["GET /api/terminals"]);
    expect(headerOf(request.mock.calls[0][1])).toBeNull();
  });

  it("proves with a signature over the nonce and sends the credential header", async () => {
    const server = provingServer(() => 1000);
    const { auth, subtle, request } = build({ stored: PAIRED, handler: server.handler });

    await auth.terminalFetch("/api/terminals");

    const [algorithm, key, data] = subtle.sign.mock.calls[0] as unknown as [unknown, CryptoKey, Uint8Array];
    expect(algorithm).toEqual({ name: "ECDSA", hash: "SHA-256" });
    expect(key).toBe(PRIVATE_KEY);
    expect(new TextDecoder().decode(data)).toBe("nonce-abc");
    const proofCall = request.mock.calls.find(([path]) => path === "/api/devices/proof");
    expect(JSON.parse(String(proofCall?.[1]?.body))).toEqual({
      device_id: "dev1",
      nonce: "nonce-abc",
      signature: SIGNATURE_B64URL,
    });
    expect(headerOf(request.mock.calls.at(-1)?.[1])).toBe("cred-1");
  });

  it("reuses the credential until shortly before it ends, then proves again", async () => {
    let now = 1000;
    const server = provingServer(() => now, 3600);
    const { auth, request } = build({ stored: PAIRED, handler: server.handler, now: () => now });

    await auth.terminalFetch("/api/terminals");
    await auth.terminalFetch("/api/terminals");
    expect(server.calls.filter((call) => call.endsWith("/api/devices/proof"))).toHaveLength(1);

    now = 1000 + 3600 - 30; // inside the refresh margin
    await auth.terminalFetch("/api/terminals");

    expect(server.calls.filter((call) => call.includes("/api/devices/proof"))).toHaveLength(2);
    expect(headerOf(request.mock.calls.at(-1)?.[1])).toBe("cred-2");
  });

  it("keeps the credential out of localStorage and sessionStorage", async () => {
    const server = provingServer(() => 1000);
    const { auth } = build({ stored: PAIRED, handler: server.handler });

    await auth.terminalFetch("/api/terminals");

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("proves again once and retries when a terminal route answers 403", async () => {
    const server = provingServer(() => 1000);
    let refusals = 1;
    const { auth, request } = build({
      stored: PAIRED,
      handler: (path, init) => {
        if (path === "/api/terminals" && refusals-- > 0) return new ApiError(403, "not paired");
        return server.handler(path, init);
      },
    });

    await expect(auth.terminalFetch("/api/terminals")).resolves.toEqual({ sessions: [] });

    const sent = request.mock.calls.filter(([path]) => path === "/api/terminals").map(([, init]) => headerOf(init));
    expect(sent).toEqual(["cred-1", "cred-2"]);
  });

  it("gives up with the server's 403 after the one retry", async () => {
    const server = provingServer(() => 1000);
    const { auth, request } = build({
      stored: PAIRED,
      handler: (path, init) => (path === "/api/terminals" ? new ApiError(403, "no") : server.handler(path, init)),
    });

    await expect(auth.terminalFetch("/api/terminals")).rejects.toMatchObject({ status: 403 });
    expect(request.mock.calls.filter(([path]) => path === "/api/terminals")).toHaveLength(2);
  });

  it("drops the stored device when the proof is refused", async () => {
    const { auth, store } = build({
      stored: PAIRED,
      handler: (path) => (path === "/api/devices/challenge" ? { nonce: "n", expires_at: 1060 } : new ApiError(403, "no")),
    });

    await expect(auth.terminalFetch("/api/terminals")).rejects.toBeInstanceOf(NotPairedError);

    expect(store.current()).toBeNull();
    expect(await auth.deviceId()).toBeNull();
  });
});

describe("removing this device", () => {
  it("deletes it on the server with its credential, then forgets the key", async () => {
    const server = provingServer(() => 1000);
    const { auth, store, request } = build({
      stored: PAIRED,
      handler: (path, init) => (path === "/api/devices/dev1" ? { revoked: "dev1" } : server.handler(path, init)),
    });

    await auth.removeSelf();

    const deleteCall = request.mock.calls.find(([path]) => path === "/api/devices/dev1");
    expect(deleteCall?.[1]?.method).toBe("DELETE");
    expect(headerOf(deleteCall?.[1])).toBe("cred-1");
    expect(store.current()).toBeNull();
  });
});
