import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "katex/dist/katex.min.css";
import "./workspace.css";
import "./controls.css";
import "./surfaces.css";
import "./workbench.css";
import "./ide.css";
import "./workspace-chrome.css";
import "./components/model-library.css";
import "./circuit-resources.css";
import "./pages/synthesis.css";
import "./run-workspace.css";
import "./experiment-hub.css";
import "./preferences.css";
import "./components/compute-nodes.css";
import "./components/remote-workspace.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
