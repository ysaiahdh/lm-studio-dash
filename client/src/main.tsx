import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { applyDomTheme, readStoredPreference } from "./theme";
import { ThemeProvider } from "./context/ThemeContext";
import { RuntimeProvider } from "./context/RuntimeContext";
import { UiPrefsProvider } from "./context/UiPrefsContext";
import { DashboardStripProvider } from "./context/DashboardStripContext";
import { ErrorToastProvider } from "./context/ErrorToastContext";
import { SettingsOverlayProvider } from "./context/SettingsOverlayContext";
import { applyAllUiPrefsToDocument, readUiPrefs } from "./lib/uiPrefs";
import { TooltipProvider } from "@/components/ui/tooltip";
import App from "./App";
import "./styles/globals.css";
import "./index.css";

applyDomTheme(readStoredPreference() ?? "system");
applyAllUiPrefsToDocument(readUiPrefs());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <RuntimeProvider>
        <UiPrefsProvider>
          <DashboardStripProvider>
            <TooltipProvider delayDuration={200}>
              <ErrorToastProvider>
                <BrowserRouter>
                  <SettingsOverlayProvider>
                    <App />
                  </SettingsOverlayProvider>
                </BrowserRouter>
              </ErrorToastProvider>
            </TooltipProvider>
          </DashboardStripProvider>
        </UiPrefsProvider>
      </RuntimeProvider>
    </ThemeProvider>
  </StrictMode>
);
