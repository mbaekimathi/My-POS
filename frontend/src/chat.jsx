// The standalone Pulse chat app — its own HTML entry + manifest so it
// installs as a separate icon next to the main app. Shares the same
// localStorage session (ma_access/ma_refresh/ma_user), API layer and
// service worker; only the entry + shell differ.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import ChatApp from "./chat/ChatApp.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";
import { initPwa } from "./lib/pwa.js";
import "./index.css";

initPwa();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <AuthProvider>
      <ChatApp />
    </AuthProvider>
  </StrictMode>
);
