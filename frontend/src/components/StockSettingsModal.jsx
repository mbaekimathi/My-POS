import { useEffect } from "react";
import { createPortal } from "react-dom";
import StockSettingsCard from "./StockSettingsCard";

export default function StockSettingsModal({
  section = "COUNTER",
  open,
  readOnly = false,
  onClose,
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-3xl animate-menu-pop overflow-y-auto">
        <StockSettingsCard
          section={section}
          readOnly={readOnly}
          onClose={onClose}
        />
      </div>
    </div>,
    document.body
  );
}
