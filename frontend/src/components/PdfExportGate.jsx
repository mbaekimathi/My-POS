import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { hasPerm } from "../lib/api";
import { setPdfExportGate } from "../lib/pdf";
import CodePromptModal from "./CodePromptModal";

// Report exports (open/share/download/print via lib/pdf.js) consult the
// hook registered here: users without can_export_reports get a code
// prompt first — the 6-digit code of an employee allowed to export
// reports (a branch manager counts at allocated branches even with the
// toggle off). Approval returns a short-lived signed grant the PDF
// requests carry as ?export_grant=; prompts queue so simultaneous
// clicks surface one at a time.
export default function PdfExportGate() {
  const { user } = useAuth();
  const toast = useToast();
  const [prompt, setPrompt] = useState(null); // { branch, resolve }
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    setPdfExportGate((path) => {
      if (!user || hasPerm(user, "can_export_reports")) return null;
      const branch = new URLSearchParams(
        path.split("?")[1] ?? ""
      ).get("branch");
      queue.current = queue.current.then(
        () => new Promise((resolve) => setPrompt({ branch, resolve }))
      );
      return queue.current;
    });
    return () => setPdfExportGate(null);
  }, [user]);

  const settle = (value) => {
    prompt?.resolve(value);
    setPrompt(null);
  };

  return (
    <CodePromptModal
      open={!!prompt}
      title="Authorise report export"
      hint="Opening, sharing, downloading or printing reports needs approval — enter the 6-digit code of an employee allowed to export reports."
      endpoint="/reports/export-authorize/"
      extraBody={prompt?.branch ? { branch: prompt.branch } : undefined}
      submitLabel="Authorise & continue"
      onClose={() => settle(false)}
      onDone={(res) => {
        settle(res?.grant);
        if (res?.name) toast.success(`Export approved by ${res.name}.`);
      }}
    />
  );
}
