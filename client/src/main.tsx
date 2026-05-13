import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { applyDomTheme, readStoredPreference } from "./theme";
import { ThemeProvider } from "./context/ThemeContext";
import { RuntimeProvider } from "./context/RuntimeContext";
import { UiPrefsProvider } from "./context/UiPrefsContext";
import { DashboardStripProvider } from "./context/DashboardStripContext";
import { DashboardOverviewProvider } from "./context/DashboardOverviewContext";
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
          <BrowserRouter>
            <DashboardOverviewProvider>
              <DashboardStripProvider>
                <TooltipProvider delayDuration={200}>
                  <ErrorToastProvider>
                    <SettingsOverlayProvider>
                      <App />
                    </SettingsOverlayProvider>
                  </ErrorToastProvider>
                </TooltipProvider>
              </DashboardStripProvider>
            </DashboardOverviewProvider>
          </BrowserRouter>
        </UiPrefsProvider>
      </RuntimeProvider>
    </ThemeProvider>
  </StrictMode>
);
