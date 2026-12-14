import { QueryClientProvider } from "@tanstack/react-query";
import { webcrypto } from "node:crypto";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { Device, PairRequest } from "../api/types";
import { DevicesPage } from "./DevicesPage";
import { TerminalsLayout } from "./TerminalsLayout";

// jsdom has no IndexedDB: an in-memory stand-in for the device key store.
const memory = vi.hoisted(() => {
  let stored: unknown = null;
  return {
    set: (value: unknown) => {
      stored = value;
    },
    storage: {
      load: async () => stored,
      save: async (value: unknown) => {
        stored = value;
      },
      clear: async () => {
        stored = null;
      },
    },
  };
});
vi.mock("../api/deviceStorage", () => ({ indexedDbDeviceStorage: memory.storage }));
vi.mock("../hooks/useViewportClass", () => ({ useViewportClass: () => "narrow" }));

const REMOTE_ON = { enabled: true, expires_at: null, state: "ready", step: null, reason: null };
const RAW_KEY = new Uint8Array([4, ...Array.from({ length: 64 }, (_, i) => i + 1)]).buffer;

interface World {
  isLocal: boolean;
  devices: Device[];
  pending: PairRequest[];
  calls: { method: string; url: string; device: string | null }[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubServer(world: World) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const device = new Headers(init?.headers).get("x-ledger-device");
      world.calls.push({ method, url: input, device });
      if (input === "/api/meta") return json({ refreshed_at: null, is_local: world.isLocal, remote_mode: REMOTE_ON });
      if (input === "/api/devices" && method === "GET") return json({ devices: world.devices, pending: world.pending });
      if (input === "/api/terminals") return json({ sessions: [{ id: "s1", label: "ledger" }] });
      if (input === "/api/devices/challenge") return json({ nonce: "n1", expires_at: 9_999_999_999 });
      if (input === "/api/devices/proof") return json({ credential: "cred-1", expires_at: 9_999_999_999 });
      if (input === "/api/devices/pair-requests") {
        return json({ id: "req1", name: "Pixel", short_code: "ZZZZZZ", status: "pending", device_id: null });
      }
      if (input === "/api/devices/pair-requests/req1") {
        return json({ id: "req1", name: "Pixel", short_code: "ZZZZZZ", status: "pending", device_id: null });
      }
      if (method === "POST" || method === "DELETE") return json({ ok: true });
      return json({ detail: "unexpected" }, 500);
    }),
  );
  vi.stubGlobal("crypto", {
    subtle: {
      sign: async () => new ArrayBuffer(64),
      generateKey: async () => ({ publicKey: {}, privateKey: {} }),
      exportKey: async (format: string) => (format === "jwk" ? { kty: "EC", crv: "P-256", x: "x", y: "y" } : RAW_KEY),
      digest: (algorithm: string, data: ArrayBuffer) => webcrypto.subtle.digest(algorithm, data),
    },
  });
}

function renderPage(world: World) {
  stubServer(world);
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/terminals/devices"]}>
        <Routes>
          <Route path="/terminals" element={<TerminalsLayout />}>
            <Route path="devices" element={<DevicesPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const pixel: Device = { id: "dev1", name: "Pixel", paired_at: 1_700_000_000, last_seen: 1_700_000_100, sessions: ["s1"] };
const tablet: Device = { id: "dev2", name: "Tablet", paired_at: 1_700_000_000, last_seen: 1_700_000_100, sessions: [] };
const request: PairRequest = { id: "req9", name: "Laptop", short_code: "ABC234", status: "pending", device_id: null };

let world: World;
beforeEach(() => {
  memory.set(null);
  world = { isLocal: true, devices: [pixel, tablet], pending: [request], calls: [] };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("DevicesPage on the PC", () => {
  it("lists devices with what they have open and the pending requests with their codes", async () => {
    renderPage(world);

    const devices = await screen.findByRole("list", { name: "Paired devices" });
    const [first, second] = within(devices).getAllByRole("listitem");
    expect(first).toHaveTextContent("Pixel");
    expect(first).toHaveTextContent("Connected to ledger");
    expect(second).toHaveTextContent("Not connected");
    const pending = screen.getByRole("list", { name: "Pairing requests" });
    expect(pending).toHaveTextContent("Laptop");
    expect(pending).toHaveTextContent("ABC234");
  });

  it("names each Revoke button after its device", async () => {
    renderPage(world);
    const devices = await screen.findByRole("list", { name: "Paired devices" });

    expect(within(devices).getByRole("button", { name: "Revoke Pixel" })).toHaveTextContent("Revoke");
    expect(within(devices).getByRole("button", { name: "Revoke Tablet" })).toHaveTextContent("Revoke");
  });

  it("shows a pending request's short code under a Pairing code caption", async () => {
    renderPage(world);
    const pending = await screen.findByRole("list", { name: "Pairing requests" });

    expect(within(pending).getByRole("figure", { name: "Pairing code" })).toHaveTextContent("ABC234");
  });

  it("approves and rejects a pending request", async () => {
    renderPage(world);
    const pending = await screen.findByRole("list", { name: "Pairing requests" });

    fireEvent.click(within(pending).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(world.calls.map((c) => `${c.method} ${c.url}`)).toContain("POST /api/devices/pair-requests/req9/approve"),
    );
    fireEvent.click(within(pending).getByRole("button", { name: "Reject" }));
    await waitFor(() =>
      expect(world.calls.map((c) => `${c.method} ${c.url}`)).toContain("POST /api/devices/pair-requests/req9/reject"),
    );
  });

  it("makes Approve the primary button and Reject a plain one", async () => {
    renderPage(world);
    const pending = await screen.findByRole("list", { name: "Pairing requests" });

    expect(within(pending).getByRole("button", { name: "Approve" })).toHaveClass("button-primary");
    const reject = within(pending).getByRole("button", { name: "Reject" });
    expect(reject).toHaveClass("button");
    expect(reject).not.toHaveClass("button-danger");
  });

  it("revokes a device only after confirmation", async () => {
    renderPage(world);
    const devices = await screen.findByRole("list", { name: "Paired devices" });

    fireEvent.click(within(devices).getByRole("button", { name: "Revoke Pixel" }));
    expect(world.calls.some((c) => c.method === "DELETE")).toBe(false);
    const confirm = (await screen.findAllByRole("button", { name: "Revoke", hidden: true })).at(-1) as HTMLElement;
    fireEvent.click(confirm);

    await waitFor(() => expect(world.calls.map((c) => `${c.method} ${c.url}`)).toContain("DELETE /api/devices/dev1"));
  });

  it("never asks for or sends a device credential", async () => {
    renderPage(world);
    await screen.findByRole("list", { name: "Paired devices" });

    expect(world.calls.every((c) => c.device === null)).toBe(true);
    expect(world.calls.some((c) => c.url === "/api/devices/challenge")).toBe(false);
  });
});

describe("DevicesPage on another device", () => {
  beforeEach(() => {
    world.isLocal = false;
  });

  it("offers pairing, works out the short code locally and waits for the PC", async () => {
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Device name"), { target: { value: "Pixel" } });
    fireEvent.click(screen.getByRole("button", { name: "Request pairing" }));

    expect(await screen.findByRole("figure", { name: "Pairing code" })).toHaveTextContent("B3J2NK");
    expect(screen.getByText(/Waiting for the PC/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("keeps Request pairing primary while it is requesting", async () => {
    renderPage(world);

    fireEvent.change(await screen.findByLabelText("Device name"), { target: { value: "Pixel" } });
    expect(screen.getByRole("button", { name: "Request pairing" })).toHaveClass("button-primary");
    fireEvent.click(screen.getByRole("button", { name: "Request pairing" }));

    expect(await screen.findByRole("button", { name: "Requesting…" })).toHaveClass("button-primary");
  });

  it("shows a visible Device name label that names the input", async () => {
    renderPage(world);

    const input = await screen.findByLabelText("Device name");
    expect(input).toBe(screen.getByRole("textbox", { name: "Device name" }));
    expect(screen.getByText("Device name").tagName).toBe("LABEL");
  });

  it("shows the device list with no approve or reject, and removes only itself", async () => {
    memory.set({ key: { publicKey: {}, privateKey: {} }, deviceId: "dev1" });
    renderPage(world);

    const devices = await screen.findByRole("list", { name: "Paired devices" });
    expect(screen.queryByText("Pairing requests")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Revoke/ })).not.toBeInTheDocument();
    const [own, other] = within(devices).getAllByRole("listitem");
    expect(own).toHaveTextContent("Pixel (this device)");
    expect(within(own).getByRole("button", { name: "Remove this device" })).toBeInTheDocument();
    expect(within(other).queryByRole("button")).not.toBeInTheDocument();
  });

  it("sends the device credential with the list request", async () => {
    memory.set({ key: { publicKey: {}, privateKey: {} }, deviceId: "dev1" });
    renderPage(world);
    await screen.findByRole("list", { name: "Paired devices" });

    expect(world.calls.find((c) => c.url === "/api/devices")?.device).toBe("cred-1");
  });

  it("removes this device after confirmation and then offers pairing again", async () => {
    memory.set({ key: { publicKey: {}, privateKey: {} }, deviceId: "dev1" });
    renderPage(world);
    fireEvent.click(await screen.findByRole("button", { name: "Remove this device" }));

    const confirm = (await screen.findAllByRole("button", { name: "Remove", hidden: true })).at(-1) as HTMLElement;
    fireEvent.click(confirm);

    await waitFor(() => expect(world.calls.map((c) => `${c.method} ${c.url}`)).toContain("DELETE /api/devices/dev1"));
    expect(await screen.findByLabelText("Device name")).toBeInTheDocument();
  });
});
