"use client";

import { useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import App from "./App";

const DIRECTOR_DESK_STYLE_URL = "/director-desk/index.css";

export default function DirectorDeskEmbed() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const shadowRoot = host.attachShadow({ mode: "open" });
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = DIRECTOR_DESK_STYLE_URL;
    shadowRoot.appendChild(style);

    const reset = document.createElement("style");
    reset.textContent = `
      :host {
        position: absolute;
        inset: 0;
        display: block;
        z-index: 100;
        color-scheme: dark;
        --bg-rgb: 9 9 9;
        --surface-rgb: 26 26 26;
        --surface-hover-rgb: 34 34 34;
        --panel-rgb: 26 26 26;
        --field-rgb: 10 10 12;
        --border-rgb: 42 42 42;
        --text-rgb: 255 255 255;
        --text-muted-rgb: 136 136 136;
        --text-dim-rgb: 95 95 95;
        --accent-rgb: 3 150 255;
        --accent-hover-rgb: 96 165 250;
        --overlay-rgb: 0 0 0;
        --ui-shadow-panel: 0 14px 34px rgba(0, 0, 0, 0.38);
        font-family: "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: rgb(var(--bg-rgb));
        color: rgb(var(--text-rgb));
      }
      *, *::before, *::after { box-sizing: border-box; }
      button, input, select, textarea { font: inherit; }
    `;
    shadowRoot.appendChild(reset);

    const rootElement = document.createElement("div");
    rootElement.style.cssText = "width:100%;height:100%;min-height:0;";
    shadowRoot.appendChild(rootElement);

    const root: Root = createRoot(rootElement);
    root.render(<App />);

    return () => {
      root.unmount();
      shadowRoot.replaceChildren();
    };
  }, []);

  return <div ref={hostRef} className="director-desk-embed" aria-label="3D导演台" />;
}
