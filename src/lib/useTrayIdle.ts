import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { api } from "./ipc";
import { canDiscardTray } from "./trayIdle";
import { useAppStore } from "../store/useAppStore";

export function useTrayIdle() {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let active = true;
    let stop: (() => void) | undefined;
    void api
      .onEvent<number>("tray:idle", (generation) => {
        const { loading, settings } = useAppStore.getState();
        if (!active || loading || !settings || !canDiscardTray(document)) return;
        // A failed/missing reply retains the webview; a stale reply is rejected
        // by Rust when the user has reopened or hidden a different generation.
        void invoke("tray_idle_ready", { generation }).catch(() => {});
      })
      .then((unlisten) => {
        if (active) stop = unlisten;
        else unlisten();
      })
      .catch(() => {});
    return () => {
      active = false;
      stop?.();
    };
  }, []);
}
