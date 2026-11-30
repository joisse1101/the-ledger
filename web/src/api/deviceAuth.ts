// How this browser proves it is a paired device. The key never leaves the browser: only the
// public half is sent, and each proof is a signature over a fresh server nonce. The resulting
// credential is held in memory only (a reload proves again), so a script that reads storage finds
// nothing it can replay.
//
// Local requests (the PC's own browser) never pair and so never carry the header: this module sends
// `x-ledger-device` only once a device id is stored.

import { ApiError, apiFetch } from "./client";
import { indexedDbDeviceStorage, type DeviceStorage, type StoredDevice } from "./deviceStorage";
import type { DeviceChallenge, DeviceProof, PairRequest } from "./types";

export const DEVICE_HEADER = "x-ledger-device";

const KEY_ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN_ALGORITHM = { name: "ECDSA", hash: "SHA-256" } as const;
/** Refresh this long before the server says a credential ends, so a request never races expiry. */
const REFRESH_MARGIN_SECONDS = 60;
const POLL_MS = 2000;
const SHORT_CODE_LENGTH = 6;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const JSON_HEADERS = { "Content-Type": "application/json" };

/** The stored pairing is gone or refused: this device must pair again. */
export class NotPairedError extends Error {
  constructor() {
    super("This device isn't paired any more.");
    this.name = "NotPairedError";
  }
}

export type PairingOutcome = "approved" | "rejected" | "expired";

export interface PairingRequest {
  id: string;
  /** Worked out here from this device's own public key, to compare with the PC's. */
  shortCode: string;
}

export function base64Url(bytes: ArrayBuffer): string {
  let binary = "";
  new Uint8Array(bytes).forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 4648 base32, uppercase, no padding. */
export function base32(bytes: ArrayBuffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of new Uint8Array(bytes)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

/** Everything that touches the machine, so tests replace it. */
export interface DeviceAuthDeps {
  storage: DeviceStorage;
  request: typeof apiFetch;
  subtle: () => SubtleCrypto;
  /** POSIX seconds. */
  now: () => number;
  wait: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function createDeviceAuth(overrides: Partial<DeviceAuthDeps> = {}) {
  const deps: DeviceAuthDeps = {
    storage: indexedDbDeviceStorage,
    request: apiFetch,
    subtle: () => crypto.subtle,
    now: () => Date.now() / 1000,
    wait: waitFor,
    ...overrides,
  };
  let cached: { value: string; expiresAt: number } | null = null;
  let inflight: Promise<string> | null = null;

  async function forget(): Promise<void> {
    cached = null;
    await deps.storage.clear();
  }

  async function prove(device: StoredDevice, id: string): Promise<string> {
    const { nonce } = await deps.request<DeviceChallenge>("/api/devices/challenge");
    const signature = await deps
      .subtle()
      .sign(SIGN_ALGORITHM, device.key.privateKey, new TextEncoder().encode(nonce));
    try {
      const proof = await deps.request<DeviceProof>("/api/devices/proof", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ device_id: id, nonce, signature: base64Url(signature) }),
      });
      cached = { value: proof.credential, expiresAt: proof.expires_at };
      return proof.credential;
    } catch (error) {
      // The server answers every proof failure the same way (403). Signing is local, so a refusal
      // means the pairing is gone (revoked on the PC).
      if (error instanceof ApiError && error.status === 403) {
        await forget();
        throw new NotPairedError();
      }
      throw error;
    }
  }

  /** A credential for this device, or null when it isn't paired (so a request goes without one). */
  async function credential(force = false): Promise<string | null> {
    const device = await deps.storage.load();
    if (!device?.deviceId) return null;
    if (!force && cached && cached.expiresAt - REFRESH_MARGIN_SECONDS > deps.now()) return cached.value;
    // One proof at a time: several requests starting together share it.
    inflight ??= prove(device, device.deviceId).finally(() => {
      inflight = null;
    });
    return inflight;
  }

  async function deviceId(): Promise<string | null> {
    return (await deps.storage.load())?.deviceId ?? null;
  }

  /** `apiFetch` plus the device credential. A 403 may mean the credential ended early (Remote mode
   *  restarted), so a paired device proves once more and retries once before giving up. */
  async function terminalFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
    const send = async (force: boolean) => {
      const value = await credential(force);
      const headers = new Headers(init.headers);
      if (value) headers.set(DEVICE_HEADER, value);
      return deps.request<T>(path, { ...init, headers });
    };
    try {
      return await send(false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403 && (await deviceId()) !== null) return send(true);
      throw error;
    }
  }

  /** Makes a fresh key pair and asks the PC to approve it. The new key replaces any older one. */
  async function requestPairing(name: string): Promise<PairingRequest> {
    const subtle = deps.subtle();
    const key = (await subtle.generateKey(KEY_ALGORITHM, false, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = await subtle.exportKey("jwk", key.publicKey);
    const raw = await subtle.exportKey("raw", key.publicKey);
    const digest = await subtle.digest("SHA-256", raw);
    const created = await deps.request<PairRequest>("/api/devices/pair-requests", {
      method: "POST",
      headers: JSON_HEADERS,
      // Only the public members: the server rejects anything else.
      body: JSON.stringify({ name, public_key_jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } }),
    });
    cached = null;
    await deps.storage.save({ key, deviceId: null });
    return { id: created.id, shortCode: base32(digest).slice(0, SHORT_CODE_LENGTH) };
  }

  /** Polls until the PC approves or rejects the request, or it expires (the server forgets it
   *  after ten minutes and answers 404). Stores the device id on approval. */
  async function waitForApproval(requestId: string, signal?: AbortSignal): Promise<PairingOutcome> {
    for (;;) {
      let request: PairRequest;
      try {
        request = await deps.request<PairRequest>(`/api/devices/pair-requests/${encodeURIComponent(requestId)}`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return "expired";
        throw error;
      }
      if (request.status === "rejected") return "rejected";
      if (request.status === "approved" && request.device_id) {
        const device = await deps.storage.load();
        if (!device) throw new NotPairedError();
        await deps.storage.save({ ...device, deviceId: request.device_id });
        return "approved";
      }
      await deps.wait(POLL_MS, signal);
    }
  }

  /** Unpairs this device on the server (proven by its credential), then forgets the key. */
  async function removeSelf(): Promise<void> {
    const id = await deviceId();
    if (id === null) return;
    await terminalFetch(`/api/devices/${encodeURIComponent(id)}`, { method: "DELETE" });
    await forget();
  }

  return { terminalFetch, requestPairing, waitForApproval, removeSelf, deviceId, credential };
}

export const deviceAuth = createDeviceAuth();
