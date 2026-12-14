import { code128B } from "../lib/barcode";

// Renders a real, scannable Code 128-B barcode. Modules are drawn as
// proportional flex cells so the barcode fills the receipt width at
// any size — bar width precision survives printing.
export default function Barcode({ value, height = 34, className = "" }) {
  const widths = value ? code128B(value) : [];
  return (
    <div
      className={`flex w-full items-stretch ${className}`}
      style={{ height }}
      aria-hidden
    >
      {widths.map((w, i) => (
        <span
          key={i}
          style={{ flexGrow: w, flexShrink: 0, flexBasis: 0 }}
          className={i % 2 === 0 ? "bg-slate-900" : "bg-white"}
        />
      ))}
    </div>
  );
}
