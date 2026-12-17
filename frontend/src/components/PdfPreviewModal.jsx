import {
  ExternalLink,
  FileDown,
  FileText,
  Printer,
  Share2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useToast } from "../context/ToastContext";
import {
  downloadPdf,
  fetchPdfBlob,
  openPdf,
  printPdf,
  sharePdf,
} from "../lib/pdf";
import ModalShell from "./ModalShell";
import { Button, Spinner } from "./ui";

/**
 * In-app PDF preview popup — fetches the document through the shared
 * blob cache, shows it embedded, and offers print / share / download /
 * open-in-tab actions on the same cached bytes.
 *
 * `doc`: { path, filename, title } — null/undefined closes the modal.
 */
export default function PdfPreviewModal({ doc, onClose }) {
  const toast = useToast();
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!doc) return undefined;
    let alive = true;
    let objectUrl = null;
    setUrl(null);
    setError(null);
    fetchPdfBlob(doc.path)
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => {
        if (alive) setError(err.message);
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [doc]);

  if (!doc) return null;

  const run = (key, fn, messages = {}) => async () => {
    setBusy(key);
    try {
      const msg = messages[await fn()];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <ModalShell
      icon={FileText}
      iconCls="bg-gradient-to-br from-slate-600 to-slate-800 shadow-slate-600/25"
      title={doc.title}
      sub={doc.filename}
      onClose={onClose}
      xl
      flush
    >
      <div className="bg-slate-200/70 p-4 dark:bg-slate-950/60 dark:p-3">
        {error ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <FileText className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm text-rose-500">{error}</p>
          </div>
        ) : !url ? (
          <div className="flex h-full items-center justify-center p-16">
            <Spinner />
          </div>
        ) : (
          <iframe
            title={doc.title}
            src={`${url}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
            className="h-[62dvh] w-full rounded-lg border-0 bg-white shadow-xl ring-1 ring-slate-900/10"
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/80 px-5 py-3.5 dark:border-white/5">
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "print"}
              onClick={run("print", () => printPdf(doc.path, doc.filename), {
                printed: "Sent to the printer.",
                shared: "Use the share sheet to print or save.",
                downloaded: "Printing unavailable — downloaded instead.",
              })}
            >
              <Printer className="h-4 w-4" />
              Print
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "share"}
              onClick={run("share", () =>
                sharePdf(doc.path, doc.filename, { title: doc.title }), {
                copied: "Details copied to clipboard.",
                downloaded: "Sharing unavailable — downloaded instead.",
              })}
            >
              <Share2 className="h-4 w-4" />
              Share
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "open"}
              onClick={run("open", () => openPdf(doc.path, doc.filename), {
                downloaded: "Couldn't open a tab — downloaded instead.",
              })}
            >
              <ExternalLink className="h-4 w-4" />
              Open
            </Button>
            <Button
              size="sm"
              loading={busy === "download"}
              onClick={run("download", () =>
                downloadPdf(doc.path, doc.filename), {
                downloaded: "Downloaded.",
              })}
            >
              <FileDown className="h-4 w-4" />
              Download
            </Button>
          </div>
    </ModalShell>
  );
}
