// Shared page hero — the header block at the top of every dashboard
// page. Icon tile + title (+ optional badges) on the left, subtitle
// under the title, and all page actions grouped on the right so they
// wrap as one unit below the title on narrow screens.
//
//   <PageHero icon={Vault} title="Till/Reports" sub="…">
//     <select … />
//     <Button … />
//   </PageHero>
//
// `tone` picks the icon-tile accent — a TONES key or a custom
// gradient class list. `badges` renders next to the title, `eyebrow`
// renders a small line above it (breadcrumbs).

const TONES = {
  indigo: "from-indigo-600 to-violet-600 shadow-indigo-600/25",
  amber: "from-amber-500 to-orange-600 shadow-amber-600/25",
  emerald: "from-emerald-600 to-teal-600 shadow-emerald-600/25",
};

export default function PageHero({
  icon: Icon,
  tone = "indigo",
  eyebrow = null,
  title,
  badges = null,
  sub = null,
  actions = null,
  children = null,
  className = "",
}) {
  return (
    <div
      className={`mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3 ${className}`}
    >
      <div className="flex min-w-0 items-start gap-3.5">
        {Icon && (
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md ${TONES[tone] ?? tone}`}
          >
            <Icon className="h-5.5 w-5.5" />
          </span>
        )}
        <div className="min-w-0">
          {eyebrow}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              {title}
            </h2>
            {badges}
          </div>
          {sub && (
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {sub}
            </p>
          )}
        </div>
      </div>
      {(actions || children) && (
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {children}
        </div>
      )}
    </div>
  );
}
