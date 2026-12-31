import { ExternalLink, FileDown, Printer, Share2 } from "lucide-react";
import { useState } from "react";
import { useToast } from "../context/ToastContext";
import { downloadPdf, openPdf, printPdf, sharePdf } from "../lib/pdf";
import { Button } from "./ui";

/** The standard report export row — Open / Share / Download / Print —
 * wired to a server-side PDF endpoint. `path` is the full `/…/pdf/?…`
 * URL (query already built by the caller), `filename` the download
 * name, `title` the share-sheet title. */
export default function PdfActions({ path, filename, title }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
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
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        loading={busy === "open"}
        onClick={run("open", () => openPdf(path, filename), {
          downloaded:
            "Couldn't open a preview tab — the report was downloaded instead.",
        })}
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Open Report
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "share"}
        onClick={run("share", () =>
          sharePdf(path, filename, { title }), {
          copied: "Report details copied to clipboard.",
          downloaded:
            "Sharing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Share2 className="h-3.5 w-3.5" />
        Share
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "download"}
        onClick={run("download", () => downloadPdf(path, filename), {
          downloaded: "Report downloaded.",
        })}
      >
        <FileDown className="h-3.5 w-3.5" />
        Download
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "print"}
        onClick={run("print", () => printPdf(path, filename), {
          printed: "Report sent to the printer.",
          shared: "Use the share sheet to print or save the report.",
          downloaded:
            "Printing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Printer className="h-3.5 w-3.5" />
        Print
      </Button>
    </div>
  );
}
