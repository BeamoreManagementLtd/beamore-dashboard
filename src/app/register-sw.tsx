"use client";

import { useEffect } from "react";

/** Registers the service worker that makes the dashboard installable (production only, so dev reloads stay simple). */
export default function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}
