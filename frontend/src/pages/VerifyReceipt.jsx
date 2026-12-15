import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import ReceiptModal from "../components/ReceiptModal";
import { Button, Card, FullPageLoader } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api, destinationFor } from "../lib/api";
import { payThroughLines, posSettingsOf } from "../lib/posSettings";

// Landing page for the verification QR printed on receipts. The code
// is encrypted, so receipt details can only be viewed inside a staff
// session — RequireAuth sends scanners to /login and back here.
export default function VerifyReceipt() {
  const { code } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState({ sale: null, branch: null, error: null });

  useEffect(() => {
    let on = true;
    (async () => {
      try {
        const r = await api("/receipts/lookup/", {
          method: "POST",
          body: { code },
        });
        let branch = null;
        try {
          branch = await api(`/branches/${r.sale.branch}/`);
        } catch {
          /* scoped or offline — the receipt still renders */
        }
        if (on) setState({ sale: r.sale, branch, error: null });
      } catch (err) {
        if (on)
          setState({
            sale: null,
            branch: null,
            error: err.data?.detail ?? err.message,
          });
      }
    })();
    return () => {
      on = false;
    };
  }, [code]);

  const home = destinationFor(user);

  if (state.error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-100 p-4 dark:bg-slate-950">
        <Card className="w-full max-w-sm p-6 text-center">
          <p className="font-display font-semibold">Receipt unavailable</p>
          <p className="mt-1 text-sm text-slate-500">{state.error}</p>
          <Button
            className="mt-4 w-full"
            onClick={() => navigate(home, { replace: true })}
          >
            Back to dashboard
          </Button>
        </Card>
      </div>
    );
  }
  if (!state.sale) return <FullPageLoader />;

  const cfg = posSettingsOf(state.branch);
  return (
    <ReceiptModal
      sale={state.sale}
      branch={state.branch ?? { name: state.sale.branch_name }}
      settings={cfg.receipt}
      autoPrint={false}
      closeLabel="Done"
      paper={cfg.printer.paper}
      payThrough={payThroughLines(cfg)}
      onClose={() => navigate(home, { replace: true })}
    />
  );
}
