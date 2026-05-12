import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { applyDomTheme, readStoredPreference } from "./theme";
import { ThemeProvider } from "./context/ThemeContext";
import { applyUiDensityToDocument, readUiPrefs } from "./lib/uiPrefs";
import App from "./App";
import "./index.css";

applyDomTheme(readStoredPreference() ?? "system");
applyUiDensityToDocument(readUiPrefs().density);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ThemeProvider>
  </StrictMode>
);
