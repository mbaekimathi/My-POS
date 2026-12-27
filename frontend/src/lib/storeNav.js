import {
  ArrowLeftRight,
  Boxes,
  ChartColumn,
  ChartLine,
  ClipboardList,
  Factory,
  FileText,
  Package,
  PackageMinus,
  PackageSearch,
  ReceiptText,
  ScanBarcode,
  Settings2,
  ShoppingBasket,
  Warehouse,
} from "lucide-react";
import { featureEnabled } from "./sections";

export const LAST_STORE_SECTION_KEY = "ma_store_last_section";

export function productionNav(base) {
  return [
    {
      icon: Factory,
      label: "Production Management",
      to: `${base}/production-management`,
      end: true,
    },
    {
      icon: Warehouse,
      label: "Production Store",
      to: `${base}/production-management/store`,
    },
    {
      icon: ClipboardList,
      label: "Production Requisition",
      to: `${base}/production-management/requisitions`,
    },
    {
      icon: ChartLine,
      label: "Production Analytics",
      to: `${base}/production-management/analytics`,
    },
    {
      icon: ChartColumn,
      label: "Production Report",
      to: `${base}/production-management/report`,
    },
    {
      icon: Settings2,
      label: "Production Settings",
      to: `${base}/production-management/settings`,
    },
  ];
}

// The "what to do" menu shared by the production store pages
// (ProductionStore / ProductionRequests / ProductionReturns) via
// StockActionSelect's `actions` prop. `feats` filters out entries the
// company has switched off.
export function productionStoreActions(base, feats) {
  return [
    {
      slug: "requests",
      label: "Request from Store",
      icon: PackageSearch,
      tone: "amber",
      to: `${base}/production-management/requests`,
    },
    {
      slug: "returns",
      label: "Return to Store",
      icon: PackageMinus,
      tone: "rose",
      to: `${base}/production-management/returns`,
    },
  ].filter((a) =>
    featureEnabled(feats, a.slug === "requests" ? "production_requests" : "production_returns")
  );
}

export function storeNav(base, section = "COUNTER", feats) {
  // Company feature switches may disable one store half — fall back to
  // the enabled section's links, or drop them when the whole store is
  // off (leaving just the shared pages).
  const on = (s) =>
    featureEnabled(feats, s === "SHELF" ? "store_shelf" : "store_counter");
  const eff = on(section) ? section : on("SHELF") ? "SHELF" : "COUNTER";
  const storeOn = on("COUNTER") || on("SHELF");

  const itemLink =
    eff === "SHELF"
      ? {
          icon: Boxes,
          label: "Shelf Item Management",
          to: `${base}/store-management/shelf-items`,
        }
      : {
          icon: ShoppingBasket,
          label: "Counter Item Management",
          to: `${base}/store-management/counter-items`,
        };

  return [
    ...(storeOn ? [itemLink] : []),
    {
      icon: ClipboardList,
      label: "Requisitions",
      to: `${base}/store-management/requisitions`,
    },
    ...(storeOn
      ? [
          {
            icon: Package,
            label: "Stock",
            to: `${base}/store-management/${
              eff === "SHELF" ? "shelf" : "counter"
            }-stock`,
          },
        ]
      : []),
  ];
}

export function reportNav(base, section = "COUNTER") {
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const sectionSlug = section === "SHELF" ? "shelf" : "counter";
  return [
    {
      icon: FileText,
      label: "Requisitions Report",
      to: `${base}/store-management/requisitions-report`,
    },
    {
      icon: ReceiptText,
      label: "Purchase Report",
      to: `${base}/store-management/purchase-report`,
    },
    {
      icon: ArrowLeftRight,
      label: "Stock Movement Report",
      to: `${base}/store-management/stock-movement-report`,
    },
    {
      icon: ScanBarcode,
      label: `${sectionName} Serial Tracking`,
      to: `${base}/store-management/${sectionSlug}-serial-tracking`,
    },
  ];
}
