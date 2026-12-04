import { useEffect, useRef, useState } from "react";
import {
  localProviderConnection,
  type ProviderConnection,
} from "@application-agent/agent-core";

export function useDraftConnection() {
  const [endpoint, setEndpoint] = useState("http://127.0.0.1:8000/v1/draft");
  const [token, setToken] = useState("");
  const [connection, setConnection] = useState<ProviderConnection>();
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState("");
  const connectionAttempt = useRef<AbortController | null>(null);
  useEffect(() => () => connectionAttempt.current?.abort(), []);

  function clearConnection() {
    connectionAttempt.current?.abort();
    connectionAttempt.current = null;
    setConnection(undefined);
    setConnectionBusy(false);
    setConnectionStatus("");
  }

  async function manageConnection(action: "connect" | "status" | "disconnect") {
    connectionAttempt.current?.abort();
    const controller = new AbortController();
    connectionAttempt.current = controller;
    setConnectionBusy(true);
    setConnectionStatus("");
    try {
      const granted = await chrome.permissions.request({
        origins: ["http://127.0.0.1/*"],
      });
      controller.signal.throwIfAborted();
      if (!granted) throw new Error("Local draft service access was declined.");
      const service = localProviderConnection(endpoint, token);
      if (action === "connect") {
        const url = await service.connect(controller.signal);
        controller.signal.throwIfAborted();
        await chrome.tabs.create({ url });
        setConnectionStatus(
          "Complete sign-in in ChatGPT, then return and check the connection.",
        );
      } else {
        const current = await service[action](controller.signal);
        controller.signal.throwIfAborted();
        setConnection(current);
        if (action === "disconnect" && current.provider === "chatgpt") {
          setConnectionStatus(
            current.remoteRevocationConfirmed === false
              ? "Disconnected locally. Open ChatGPT settings to finish revoking access."
              : "ChatGPT disconnected.",
          );
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setConnection(undefined);
        setConnectionStatus(
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      if (connectionAttempt.current === controller) {
        connectionAttempt.current = null;
        setConnectionBusy(false);
      }
    }
  }

  return {
    endpoint,
    setEndpoint,
    token,
    setToken,
    connection,
    connectionBusy,
    connectionStatus,
    clearConnection,
    manageConnection,
  };
}
