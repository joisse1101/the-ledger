import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { fetchTerminalTicket, useLive, useTerminals } from "../api/queries";
import { TerminalTextBox } from "../components/terminals/TerminalTextBox";
import { parseTerminalFrame, terminalSocketUrl } from "../api/terminalSocket";
import { AutoApproveControl } from "../components/sessions/AutoApproveControl";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { useTouchScroll } from "../hooks/useTouchScroll";
import { useViewportClass } from "../hooks/useViewportClass";
import styles from "./TerminalView.module.css";

type Connection =
  | { kind: "connecting" }
  | { kind: "open" }
  | { kind: "exited"; code: number | null }
  | { kind: "closed"; reason: string };

/** Keys a phone's keyboard lacks, sent as the bytes a terminal would send for them. */
const EXTRA_KEYS: { label: string; data: string; wide?: boolean }[] = [
  { label: "Esc", data: "\x1b" },
  { label: "Tab", data: "\t" },
  { label: "Shift-Tab", data: "\x1b[Z", wide: true }, // switches Claude's permission mode
  { label: "Ctrl-C", data: "\x03" },
  { label: "←", data: "\x1b[D" },
  { label: "↓", data: "\x1b[B" },
  { label: "↑", data: "\x1b[A" },
  { label: "→", data: "\x1b[C" },
  { label: "PgUp", data: "\x1b[5~" },
  { label: "PgDn", data: "\x1b[6~" },
];
const KEY_ARIA: Record<string, string> = {
  "←": "Left",
  "↓": "Down",
  "↑": "Up",
  "→": "Right",
  PgUp: "Page Up",
  PgDn: "Page Down",
};
const FONT_SIZE = 14;
const LOST_MESSAGE = "The connection was lost.";

/** The terminal's colours come from the page's tokens, so it follows the theme. */
function themeFromTokens() {
  const styles = getComputedStyle(document.documentElement);
  const background = styles.getPropertyValue("--bg-surface").trim();
  const foreground = styles.getPropertyValue("--text-main").trim();
  const cursor = styles.getPropertyValue("--brand-accent").trim();
  return { background: background || undefined, foreground: foreground || undefined, cursor: cursor || undefined };
}

function connectionText(connection: Connection): string {
  switch (connection.kind) {
    case "connecting":
      return "Connecting…";
    case "open":
      return "Connected";
    case "exited":
      return "Exited";
    case "closed":
      return "Disconnected";
  }
}

/** How much of the window the on-screen keyboard covers. Android Chrome shrinks the page for the
 *  keyboard (`interactive-widget=resizes-content` in index.html), so this stays 0 there; Safari
 *  only shrinks the visual viewport, and this is the part the page must leave free. */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}

/** One portal session as a terminal. Fetches a single-use ticket, opens the WebSocket with it, writes
 *  the binary output frames to xterm.js and sends keystrokes and the size back as JSON frames. A
 *  viewer that reconnects first receives the session's recent output, so the screen comes back. */
export function TerminalViewPage() {
  const { id = "" } = useParams();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const narrow = useViewportClass() === "narrow";
  const sessions = useTerminals(ready);
  const row = sessions.data?.sessions.find((session) => session.id === id);
  const label = row?.label ?? id;
  const live = useLive({ auto: true, enabled: ready });
  // The row names its Claude session once known; the control shows only for a session that is live.
  const claudeSessionId = row?.session_id ?? null;
  const liveSession =
    claudeSessionId === null ? null : (live.data?.sessions.find((s) => s.session_id === claudeSessionId) ?? null);

  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const sendInput = useRef<(data: string) => void>(() => {});
  const [connection, setConnection] = useState<Connection>({ kind: "connecting" });
  const [attempt, setAttempt] = useState(0);
  const keyboardInset = useKeyboardInset();

  useEffect(() => {
    const container = containerRef.current;
    if (!ready || !container) return;
    let disposed = false;
    let socket: WebSocket | null = null;
    // False once the session exited or the server closed this viewer: nothing more is sent.
    let live = true;
    setConnection({ kind: "connecting" });

    // screenReaderMode gives xterm its own accessibility tree, so screen readers read new output
    // without announcing every redraw.
    const term = new Terminal({
      fontSize: FONT_SIZE,
      cursorBlink: true,
      screenReaderMode: true,
      theme: themeFromTokens(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();
    termRef.current = term;

    const send = (message: object) => {
      if (live && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    };
    const sendResize = () => send({ type: "resize", cols: term.cols, rows: term.rows });
    // One session has one size, so the device in use sets it: this viewer sends its size again when
    // it is focused or typed into (the host skips an unchanged size). Typed keys and the extra keys
    // share this one path.
    sendInput.current = (data) => {
      sendResize();
      send({ type: "input", data });
    };

    const typing = term.onData((data) => sendInput.current(data));
    container.addEventListener("focusin", sendResize);
    const observer = new ResizeObserver(() => {
      fit.fit();
      sendResize();
    });
    observer.observe(container);

    function handleText(text: string) {
      const frame = parseTerminalFrame(text);
      if (frame?.type === "exit") {
        live = false;
        setConnection({ kind: "exited", code: frame.code });
      } else if (frame?.type === "closed") {
        live = false;
        setConnection({ kind: "closed", reason: frame.reason || LOST_MESSAGE });
      }
    }

    fetchTerminalTicket(id)
      .then(({ ticket }) => {
        if (disposed) return;
        const opened = new WebSocket(terminalSocketUrl(id, ticket));
        opened.binaryType = "arraybuffer";
        opened.onopen = () => {
          setConnection({ kind: "open" });
          sendResize(); // the server then makes Claude redraw at this size
        };
        opened.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
          if (typeof event.data === "string") handleText(event.data);
          else term.write(new Uint8Array(event.data));
        };
        opened.onclose = () => {
          // A status frame already said why; only a bare drop gets the generic message.
          setConnection((current) =>
            current.kind === "open" || current.kind === "connecting" ? { kind: "closed", reason: LOST_MESSAGE } : current,
          );
        };
        socket = opened;
      })
      .catch((error: unknown) => {
        if (disposed) return;
        const reason = error instanceof Error ? error.message : LOST_MESSAGE;
        setConnection({ kind: "closed", reason });
      });

    return () => {
      disposed = true;
      observer.disconnect();
      container.removeEventListener("focusin", sendResize);
      typing.dispose();
      socket?.close();
      term.dispose();
      termRef.current = null;
      sendInput.current = () => {};
    };
  }, [id, ready, attempt]);

  useTouchScroll(containerRef, termRef, ready);

  const sendToSession = useCallback((data: string) => sendInput.current(data), []);

  const pressKey = useCallback(
    (data: string) => {
      sendToSession(data);
      termRef.current?.focus();
    },
    [sendToSession],
  );

  if (access === "unavailable") return <Navigate to="/" replace />;
  if (access === "loading") return null;
  if (access === "needs-pairing") {
    return (
      <p>
        This device isn't paired yet. <Link to="/terminals/devices">Pair it</Link> to use terminals.
      </p>
    );
  }

  return (
    <section
      className={styles.view}
      aria-label="Terminal"
      style={{ "--keyboard-inset": `${keyboardInset}px` } as CSSProperties}
    >
      <header className={styles.header}>
        <Link to="/terminals" className={styles.back}>
          ← Terminals
        </Link>
        <h1 className={styles.title}>{label}</h1>
        <span className={styles.state} role="status">
          {connectionText(connection)}
        </span>
        <AutoApproveControl session={liveSession} />
      </header>

      {connection.kind === "exited" && (
        <p className={styles.notice} role="status">
          The session ended{connection.code === null ? "" : ` (exit code ${connection.code})`}. It no longer accepts
          keystrokes.
        </p>
      )}
      {connection.kind === "closed" && (
        <p className={styles.notice} role="alert">
          <span>Disconnected: {connection.reason}</span>
          <button type="button" className="button button-primary" onClick={() => setAttempt((n) => n + 1)}>
            Reconnect
          </button>
        </p>
      )}

      <div
        ref={containerRef}
        className={styles.screen}
        data-testid="terminal-screen"
        role="group"
        aria-label="Terminal output"
      />

      {narrow && (
        <div className={styles.keys} role="group" aria-label="Extra keys">
          {EXTRA_KEYS.map(({ label: keyLabel, data, wide }) => (
            <button
              key={keyLabel}
              type="button"
              className={wide ? `button ${styles.key} ${styles.wide}` : `button ${styles.key}`}
              aria-label={KEY_ARIA[keyLabel] ?? keyLabel}
              // Keeps the terminal focused, so the phone's keyboard stays up while a key is tapped.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pressKey(data)}
            >
              {keyLabel}
            </button>
          ))}
        </div>
      )}

      {narrow && (
        <TerminalTextBox
          onSend={sendToSession}
          disabled={connection.kind !== "open"}
          primary={connection.kind !== "closed"}
        />
      )}
    </section>
  );
}
