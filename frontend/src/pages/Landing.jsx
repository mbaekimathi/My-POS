import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BookOpenCheck,
  Boxes,
  CheckCircle2,
  Receipt,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";
import Logo from "../components/Logo";
import ProfileMenu from "../components/ProfileMenu";
import ThemeToggle from "../components/ThemeToggle";
import { Button, Reveal } from "../components/ui";
import { useAuth } from "../context/AuthContext";

const features = [
  {
    icon: BookOpenCheck,
    title: "Double-Entry Ledger",
    text: "Every transaction balanced automatically — journals, ledgers and trial balance kept in sync.",
  },
  {
    icon: Receipt,
    title: "Sales & Invoicing",
    text: "Raise invoices, record receipts and track customer balances from the till to the ledger.",
  },
  {
    icon: Wallet,
    title: "Expense Tracking",
    text: "Capture purchases and petty cash, categorize spending, and keep every shilling accounted for.",
  },
  {
    icon: Boxes,
    title: "Inventory Control",
    text: "Stock-in, stock-out and valuation — your store keeper's records tie straight into the books.",
  },
  {
    icon: BarChart3,
    title: "Real-Time Reports",
    text: "Profit & loss, balance sheet and cash-flow reports generated the moment you need them.",
  },
  {
    icon: ShieldCheck,
    title: "Role-Based Access",
    text: "Admins approve every account and assign roles — branch accountant, branch store manager, branch manager and more.",
  },
];

const roles = [
  { icon: ShieldCheck, name: "Admin", desc: "Approves accounts & controls access" },
  { icon: Users, name: "Manager", desc: "Oversees operations & reports" },
  { icon: Receipt, name: "Cashier", desc: "Handles sales & daily receipts" },
  { icon: Boxes, name: "Store Keeper", desc: "Manages stock & suppliers" },
  { icon: Smartphone, name: "IT Support", desc: "Keeps the system running" },
];

const ticker = [
  "Double-Entry Ledger",
  "Sales & Invoicing",
  "Expense Tracking",
  "Inventory Control",
  "Real-Time Reports",
  "Role-Based Access",
  "Audit Trail",
  "Cash Flow",
];

const BARS = [42, 68, 50, 82, 58, 95, 74, 88, 63, 100, 79, 92];

function HeroPreview() {
  return (
    <div className="relative mx-auto mt-16 max-w-4xl animate-fade-up [animation-delay:400ms]">
      {/* Floating chips */}
      <div className="glass absolute -top-7 right-4 z-10 hidden animate-float rounded-2xl px-4 py-3 shadow-xl shadow-indigo-600/10 sm:block">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 text-white">
            <TrendingUp className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Net profit</p>
            <p className="font-display text-sm font-bold text-emerald-500">+18.2% MTD</p>
          </div>
        </div>
      </div>
      <div className="glass absolute -left-6 bottom-16 z-10 hidden animate-float-slow rounded-2xl px-4 py-3 shadow-xl shadow-indigo-600/10 sm:block">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white">
            <CheckCircle2 className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Invoice #1042</p>
            <p className="font-display text-sm font-bold">Paid · $240</p>
          </div>
        </div>
      </div>

      {/* Browser frame */}
      <div className="glass rounded-3xl p-2 shadow-2xl shadow-indigo-600/10 ring-1 ring-slate-900/5 dark:ring-white/10">
        <div className="overflow-hidden rounded-2xl border border-slate-200/60 bg-white dark:border-white/10 dark:bg-[#0a0f1e]">
          {/* Chrome bar */}
          <div className="flex items-center gap-3 border-b border-slate-200/70 px-4 py-3 dark:border-white/5">
            <span className="flex gap-1.5">
              <i className="h-2.5 w-2.5 rounded-full bg-rose-400" />
              <i className="h-2.5 w-2.5 rounded-full bg-amber-400" />
              <i className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            </span>
            <span className="hidden flex-1 justify-center sm:flex">
              <span className="rounded-lg bg-slate-100 px-4 py-1 text-[11px] font-medium text-slate-400 dark:bg-white/5">
                myaccountant.app/dashboard
              </span>
            </span>
          </div>

          <div className="grid grid-cols-[54px_1fr] sm:grid-cols-[172px_1fr]">
            {/* Mini sidebar */}
            <div className="space-y-2 border-r border-slate-200/70 bg-slate-50/80 p-3 dark:border-white/5 dark:bg-white/[0.02]">
              <div className="mb-4 flex items-center gap-2">
                <span className="h-6 w-6 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600" />
                <span className="hidden h-2 w-16 rounded-full bg-slate-200 sm:block dark:bg-white/10" />
              </div>
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-center gap-2">
                  <span
                    className={`h-6 w-6 rounded-md sm:h-5 sm:w-5 ${
                      i === 0
                        ? "bg-gradient-to-br from-indigo-500 to-violet-600"
                        : "bg-slate-200 dark:bg-white/10"
                    }`}
                  />
                  <span
                    className={`hidden h-2 rounded-full sm:block ${
                      i === 0 ? "w-14 bg-indigo-300 dark:bg-indigo-400/40" : "w-10 bg-slate-200 dark:bg-white/10"
                    }`}
                  />
                </div>
              ))}
            </div>

            {/* Mini main */}
            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid grid-cols-3 gap-3">
                {[
                  ["Revenue", "from-emerald-500 to-teal-500"],
                  ["Expenses", "from-rose-500 to-pink-500"],
                  ["Net", "from-indigo-500 to-violet-500"],
                ].map(([l, g]) => (
                  <div key={l} className="rounded-xl border border-slate-200/70 p-3 dark:border-white/5">
                    <span className={`block h-1.5 w-8 rounded-full bg-gradient-to-r ${g}`} />
                    <span className="mt-2.5 block h-3 w-12 rounded bg-slate-200 dark:bg-white/10" />
                    <span className="mt-1.5 block h-2 w-8 rounded bg-slate-100 dark:bg-white/5" />
                  </div>
                ))}
              </div>

              {/* Animated bar chart */}
              <div className="rounded-xl border border-slate-200/70 p-3 dark:border-white/5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="h-2 w-20 rounded-full bg-slate-200 dark:bg-white/10" />
                  <span className="h-2 w-10 rounded-full bg-indigo-200 dark:bg-indigo-400/30" />
                </div>
                <div className="flex h-24 items-end gap-1.5 sm:h-28 sm:gap-2">
                  {BARS.map((h, i) => (
                    <div
                      key={i}
                      style={{ height: `${h}%`, animationDelay: `${600 + i * 70}ms` }}
                      className={`flex-1 origin-bottom animate-grow-bar rounded-t-md ${
                        i === BARS.indexOf(100)
                          ? "bg-gradient-to-t from-indigo-600 to-violet-500"
                          : "bg-indigo-200/80 dark:bg-indigo-500/20"
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Mini table rows */}
              <div className="space-y-2">
                {[0, 1].map((i) => (
                  <div key={i} className="flex items-center gap-3">
                    <span className="h-6 w-6 rounded-full bg-slate-200 dark:bg-white/10" />
                    <span className="h-2 flex-1 rounded-full bg-slate-100 dark:bg-white/5" />
                    <span className="h-4 w-12 rounded-full bg-emerald-100 dark:bg-emerald-400/15" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Under-glow */}
      <div className="pointer-events-none absolute -inset-x-8 -bottom-10 -z-10 h-40 bg-gradient-to-r from-indigo-500/20 via-violet-500/25 to-fuchsia-500/20 blur-3xl" />
    </div>
  );
}

export default function Landing() {
  const { user } = useAuth();
  return (
    <div className="min-h-screen overflow-x-clip">
      {/* Nav */}
      <header className="sticky top-0 z-40 border-b border-slate-200/60 bg-white/70 backdrop-blur-xl dark:border-white/5 dark:bg-[#060a14]/70">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Logo />
          <nav className="hidden items-center gap-8 text-sm font-medium text-slate-600 md:flex dark:text-slate-300">
            <a href="#features" className="transition-colors hover:text-indigo-600 dark:hover:text-indigo-400">Features</a>
            <a href="#roles" className="transition-colors hover:text-indigo-600 dark:hover:text-indigo-400">Roles</a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />
            {user ? (
              <ProfileMenu />
            ) : (
              <>
                <Link to="/login">
                  <Button variant="secondary" size="sm">Log in</Button>
                </Link>
                <Link to="/signup" className="hidden sm:block">
                  <Button size="sm">Get started</Button>
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative">
        <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <div className="absolute inset-0 bg-grid [mask-image:radial-gradient(ellipse_60%_55%_at_50%_0%,black,transparent)]" />
          <div className="absolute -top-24 left-[12%] h-80 w-80 animate-drift rounded-full bg-indigo-400/30 blur-3xl dark:bg-indigo-500/15" />
          <div className="absolute -top-10 right-[10%] h-72 w-72 animate-drift-slow rounded-full bg-violet-400/25 blur-3xl dark:bg-violet-500/12" />
          <div className="absolute top-64 left-1/2 h-72 w-72 -translate-x-1/2 animate-drift rounded-full bg-emerald-300/20 blur-3xl dark:bg-emerald-500/8" />
        </div>

        <div className="mx-auto max-w-7xl px-4 pt-20 text-center sm:px-6 sm:pt-28 lg:px-8">
          <span className="inline-flex animate-fade-up items-center gap-2 rounded-full border border-indigo-200/80 bg-indigo-50/80 px-4 py-1.5 text-xs font-semibold text-indigo-700 backdrop-blur dark:border-indigo-400/20 dark:bg-indigo-500/10 dark:text-indigo-300">
            <Sparkles className="h-3.5 w-3.5" />
            Complete bookkeeping for your business
          </span>
          <h1 className="mx-auto mt-6 max-w-4xl animate-fade-up font-display text-4xl font-bold leading-[1.05] tracking-tight [animation-delay:100ms] sm:text-6xl lg:text-7xl">
            All your accounts,{" "}
            <span className="text-gradient">one clean ledger</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl animate-fade-up text-base leading-relaxed text-slate-600 [animation-delay:200ms] sm:text-lg dark:text-slate-400">
            My Accountant brings sales, expenses, inventory and payroll into a
            single, secure bookkeeping system — built for every role on your
            team, on any device.
          </p>
          <div className="mt-10 flex animate-fade-up flex-col items-center justify-center gap-3 [animation-delay:300ms] sm:flex-row">
            <Link to="/signup">
              <Button size="lg" className="w-full sm:w-auto">
                Create your account <ArrowRight className="h-4.5 w-4.5" />
              </Button>
            </Link>
            <Link to="/login">
              <Button variant="secondary" size="lg" className="w-full sm:w-auto">
                Log in with your code
              </Button>
            </Link>
          </div>

          <HeroPreview />
        </div>
      </section>

      {/* Ticker */}
      <section className="mt-20 border-y border-slate-200/70 py-5 dark:border-white/5">
        <div className="flex overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]">
          <div className="flex w-max animate-marquee items-center gap-12 pr-12">
            {[...ticker, ...ticker].map((t, i) => (
              <span
                key={i}
                className="flex items-center gap-3 whitespace-nowrap text-xs font-bold uppercase tracking-[0.2em] text-slate-400 dark:text-slate-500"
              >
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                {t}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="relative mx-auto max-w-7xl px-4 py-20 sm:px-6 sm:py-28 lg:px-8">
        <div className="pointer-events-none absolute right-0 top-10 -z-10 h-72 w-72 rounded-full bg-violet-400/15 blur-3xl dark:bg-violet-500/8" />
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-indigo-600 dark:text-indigo-400">
            Why My Accountant
          </p>
          <h2 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">
            Everything your books need
          </h2>
          <p className="mt-4 text-slate-600 dark:text-slate-400">
            From the cash drawer to the balance sheet — organized, fast and safe.
          </p>
        </Reveal>
        <div className="mt-14 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, text }, i) => (
            <Reveal key={title} delay={i * 80}>
              <div className="group relative h-full overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-6 transition-all duration-300 hover:-translate-y-1.5 hover:border-indigo-300 hover:shadow-xl hover:shadow-indigo-600/10 dark:border-white/8 dark:bg-white/[0.03] dark:hover:border-indigo-400/30">
                <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-15" />
                <div className="flex items-start justify-between">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <Icon className="h-5.5 w-5.5" />
                  </div>
                  <span className="font-display text-sm font-bold text-slate-200 transition-colors group-hover:text-indigo-300 dark:text-white/10 dark:group-hover:text-indigo-400/40">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                </div>
                <h3 className="mt-5 font-display text-lg font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  {text}
                </p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Roles — dark panel */}
      <section id="roles" className="mx-auto max-w-7xl px-4 pb-20 sm:px-6 sm:pb-28 lg:px-8">
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl bg-slate-950 px-6 py-14 text-white sm:px-12 sm:py-16">
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-0 bg-grid opacity-60 [mask-image:radial-gradient(ellipse_70%_80%_at_50%_20%,black,transparent)]" />
              <div className="absolute -left-20 -top-24 h-72 w-72 animate-drift rounded-full bg-indigo-500/25 blur-3xl" />
              <div className="absolute -bottom-24 -right-16 h-72 w-72 animate-drift-slow rounded-full bg-fuchsia-500/20 blur-3xl" />
            </div>
            <div className="relative mx-auto max-w-2xl text-center">
              <p className="text-xs font-bold uppercase tracking-[0.25em] text-indigo-400">
                Team workspaces
              </p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
                Built for your whole team
              </h2>
              <p className="mt-4 text-slate-400">
                Every account is reviewed by an admin and assigned a role — each
                with its own dedicated workspace.
              </p>
            </div>
            <div className="relative mt-12 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {roles.map(({ icon: Icon, name, desc }, i) => (
                <Reveal key={name} delay={i * 70}>
                  <div className="group h-full rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-center backdrop-blur-sm transition-all duration-300 hover:-translate-y-1 hover:border-indigo-400/40 hover:bg-white/[0.08]">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-indigo-300 transition-colors duration-300 group-hover:bg-gradient-to-br group-hover:from-indigo-500 group-hover:to-violet-600 group-hover:text-white">
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-3 text-sm font-semibold">{name}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">{desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
            <div className="relative mt-12 text-center">
              <Link to="/signup">
                <Button size="lg">
                  Request your account <ArrowRight className="h-4.5 w-4.5" />
                </Button>
              </Link>
            </div>
          </div>
        </Reveal>
      </section>

      {/* CTA band */}
      <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-6 sm:pb-28 lg:px-8">
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 px-6 py-14 text-center text-white sm:px-12">
            <div className="pointer-events-none absolute inset-0 bg-dots opacity-20" />
            <div className="pointer-events-none absolute -top-20 left-1/4 h-56 w-56 rounded-full bg-white/15 blur-3xl" />
            <div className="relative">
              <h2 className="mx-auto max-w-2xl font-display text-3xl font-bold tracking-tight sm:text-4xl">
                Ready to balance the books?
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-indigo-100">
                Create your account in under a minute — an admin approves it and
                assigns your role the same day.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link to="/signup">
                  <Button
                    size="lg"
                    className="w-full bg-white text-indigo-700 shadow-xl shadow-indigo-900/20 hover:bg-indigo-50 hover:shadow-2xl sm:w-auto"
                  >
                    Get started free <ArrowUpRight className="h-4.5 w-4.5" />
                  </Button>
                </Link>
                <Link to="/login">
                  <Button
                    size="lg"
                    variant="ghost"
                    className="w-full text-white hover:bg-white/15 sm:w-auto"
                  >
                    I already have a code
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200/70 dark:border-white/5">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 py-10 sm:flex-row sm:px-6 lg:px-8">
          <Logo />
          <p className="text-sm text-slate-500 dark:text-slate-400">
            © {new Date().getFullYear()} My Accountant. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}
