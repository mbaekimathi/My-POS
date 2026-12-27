import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import InstallAppPrompt from "./components/InstallAppPrompt.jsx";
import PdfExportGate from "./components/PdfExportGate.jsx";
import SyncStatus from "./components/SyncStatus.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";
import { StockFeedProvider } from "./context/StockFeedContext.jsx";
import { StoreRequestsProvider } from "./context/StoreRequestsContext.jsx";
import { ThemeProvider } from "./context/ThemeContext.jsx";
import { ToastProvider } from "./context/ToastContext.jsx";
import { initPwa } from "./lib/pwa.js";
import "./index.css";

initPwa();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <ToastProvider>
            <StoreRequestsProvider>
              <StockFeedProvider>
                <App />
                <InstallAppPrompt />
                <PdfExportGate />
                <SyncStatus />
              </StockFeedProvider>
            </StoreRequestsProvider>
          </ToastProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>
);
