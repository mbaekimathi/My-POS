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
  Settings2,
  ShoppingBasket,
  Warehouse,
} from "lucide-react";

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
// StockActionSelect's `actions` prop.
export function productionStoreActions(base) {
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
  ];
}

export function storeNav(base, section = "COUNTER") {
  const itemLink =
    section === "SHELF"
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
    itemLink,
    {
      icon: ClipboardList,
      label: "Requisitions",
      to: `${base}/store-management/requisitions`,
    },
    {
      icon: Package,
      label: "Stock",
      to: `${base}/store-management/${
        section === "SHELF" ? "shelf" : "counter"
      }-stock`,
    },
  ];
}

export function reportNav(base) {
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
  ];
}
