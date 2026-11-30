import type { MetadataRoute } from "next";

/**
 * Lets the dashboard be installed as an app on a phone or computer (Ronan, 30 Nov 2026): its own icon and window,
 * opening on the dashboard. It's the same website, so every change reaches the installed app straight away.
 * Served without a login (see middleware), as browsers fetch it without the session cookie.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Beamore Dashboard",
    short_name: "Beamore",
    description: "Private staff dashboard for Beamore Management",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f4f4f4",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
