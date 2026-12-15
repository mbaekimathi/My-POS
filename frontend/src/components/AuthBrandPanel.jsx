import Logo from "./Logo";

const cx = (...cls) => cls.filter(Boolean).join("");
const YEAR = new Date().getFullYear();

export default function AuthBrandPanel({ children, image }) {
  return (
    <div className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-slate-950 p-12 text-white lg:flex">
      <div className="pointer-events-none absolute inset-0">
        {image && (
          <img
            src={image}
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        )}
        <div
          className={
            image
              ? "absolute inset-0 bg-gradient-to-br from-indigo-950/70 via-slate-950/35 to-violet-950/70"
              : "absolute inset-0 bg-gradient-to-br from-indigo-950/80 via-slate-950 to-violet-950/80"
          }
        />
        {image && (
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-slate-950/30" />
        )}
        <div className="absolute inset-0 bg-dots opacity-25" />
        <div className="absolute -right-24 -top-24 h-96 w-96 animate-drift rounded-full bg-indigo-500/25 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 h-96 w-96 animate-drift-slow rounded-full bg-fuchsia-500/20 blur-3xl" />
      </div>

      <Logo dark />

      <div className="relative">{children}</div>

      <p className="relative text-sm text-slate-500">
        © {YEAR} My Accountant
      </p>
    </div>
  );
}

const CHIP_TONES = {
  emerald: "from-emerald-500 to-teal-600",
  indigo: "from-indigo-500 to-violet-600",
  violet: "from-violet-500 to-purple-600",
  amber: "from-amber-500 to-orange-600",
};

export function LiveChip({
  icon: Icon,
  tone = "indigo",
  label,
  value,
  live = false,
  className,
  delay = 0,
}) {
  return (
    <div
      className={cx(
        "flex animate-float items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 backdrop-blur-md",
        className
      )}
      style={{ animationDelay: `${delay}s` }}
    >
      <span
        className={cx(
          "flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br",
          CHIP_TONES[tone] ?? CHIP_TONES.indigo
        )}
      >
        <Icon className="h-4 w-4" />
      </span>
      <div>
        <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          {live && (
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
            </span>
          )}
          {label}
        </p>
        <p className="font-display text-sm font-bold">{value}</p>
      </div>
    </div>
  );
}

export function Equalizer({ bars = 5, className }) {
  return (
    <div className={cx("flex h-6 items-end gap-1", className)} aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          className="w-1.5 origin-bottom animate-equalize rounded-full bg-gradient-to-t from-indigo-500 to-emerald-400"
          style={{
            height: `${40 + ((i * 37) % 60)}%`,
            animationDelay: `${i * 0.14}s`,
            animationDuration: `${0.9 + (i % 3) * 0.18}s`,
          }}
        />
      ))}
    </div>
  );
}

export function IconOrb({ icon: Icon, className, delay = 0, slow = false }) {
  return (
    <div
      className={cx(
        "pointer-events-none absolute flex items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-indigo-300/80 backdrop-blur-md",
        slow ? "animate-float-slow" : "animate-float",
        className
      )}
      style={{ animationDelay: `${delay}s` }}
      aria-hidden="true"
    >
      <Icon className="h-1/2 w-1/2" />
    </div>
  );
}
