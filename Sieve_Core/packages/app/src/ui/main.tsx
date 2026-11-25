import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// Recursive, bundled into the build (no outside server): one family for text and code, by its MONO axis.
import "@fontsource-variable/recursive/full.css";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
