import { ArrowRight, HandCoins, Receipt } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import PrepaymentModal from "../components/PrepaymentModal";
import { Button, Card } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { roleBase } from "../lib/api";

const BLURBS = {
  Receipts: "Every issued receipt — sales, credits, gifts and quotations.",
  Clients: "Client accounts, outstanding balances and payments.",
  Suppliers: "Supplier accounts, expenses paid and items delivered.",
  Traders: "Trader accounts — stock traded out to third parties.",
  Credits: "Credit sales awaiting payment.",
  Expenses: "Fixed expenses, due dates and other costs against the till.",
  "Till/Reports": "Till sessions, floats, drawings and daily reports.",
  KRA: "Compliance, eTIMS readiness and tax summaries.",
};

export default function Accounts() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = accountsNav(base);
  const links = nav.filter((item) => item.to && item.to !== `${base}/accounts`);
  const [prepayOpen, setPrepayOpen] = useState(false);

  return (
    <DashboardLayout nav={nav} title="Accounts">
      <div className="mx-auto max-w-4xl">
        <PageHero
          icon={Receipt}
          title="Accounts"
          sub="Till sessions, daily reports, expenses and prepayments."
        >
          <Button onClick={() => setPrepayOpen(true)}>
            <HandCoins className="h-4 w-4" />
            Record prepayment
          </Button>
        </PageHero>

        <div className="grid gap-3 sm:grid-cols-2">
          {links.map(({ icon: Icon, label, to }) => (
            <Link key={to} to={to} className="group">
              <Card className="flex items-center gap-3.5 px-5 py-4 transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md dark:hover:border-indigo-500/40">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 transition-colors group-hover:bg-indigo-100 group-hover:text-indigo-600 dark:bg-white/5 dark:text-slate-400 dark:group-hover:bg-indigo-500/15 dark:group-hover:text-indigo-400">
                  <Icon className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-display font-semibold">{label}</p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {BLURBS[label] ?? ""}
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition-all group-hover:translate-x-0.5 group-hover:text-indigo-500 dark:text-slate-600" />
              </Card>
            </Link>
          ))}
        </div>
      </div>

      <PrepaymentModal
        open={prepayOpen}
        onClose={() => setPrepayOpen(false)}
        onSaved={() => toast.success("Prepayment recorded.")}
      />
    </DashboardLayout>
  );
}
