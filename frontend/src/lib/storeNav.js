import {
  ArrowLeftRight,
  Boxes,
  ChartColumn,
  ClipboardList,
  Factory,
  FileText,
  Package,
  PackageCheck,
  PackageMinus,
  PackagePlus,
  PackageSearch,
  ReceiptText,
  Settings2,
  ShoppingBasket,
  Truck,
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
      icon: ChartColumn,
      label: "Production Report",
      to: `${base}/production-management/report`,
    },
    {
      icon: PackageSearch,
      label: "Request from Store",
      to: `${base}/production-management/requests`,
    },
    {
      icon: PackageMinus,
      label: "Return to Store",
      to: `${base}/production-management/returns`,
    },
    {
      icon: ClipboardList,
      label: "Production Requisition",
      to: `${base}/production-management/requisitions`,
    },
    {
      icon: PackagePlus,
      label: "Product Stock In",
      to: `${base}/production-management/product-stock-in`,
    },
    {
      icon: Settings2,
      label: "Production Settings",
      to: `${base}/production-management/settings`,
    },
  ];
}

export function storeNav(base, section = "COUNTER", stockSettings = null) {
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

  const settingsLabel =
    section === "SHELF" ? "Shelf Stock Settings" : "Counter Stock Settings";
  const settingsLink = stockSettings
    ? {
        icon: Settings2,
        label: settingsLabel,
        active: !!stockSettings.open,
        onClick: stockSettings.onOpen,
      }
    : {
        icon: Settings2,
        label: settingsLabel,
        to: `${base}/store-management/${
          section === "SHELF" ? "shelf" : "counter"
        }-stock-settings`,
      };

  const supplierLink =
    section === "SHELF"
      ? {
          icon: Truck,
          label: "Shelf Suppliers",
          to: `${base}/store-management/shelf-suppliers`,
        }
      : section === "COUNTER"
        ? {
            icon: Truck,
            label: "Counter Suppliers",
            to: `${base}/store-management/counter-suppliers`,
          }
        : {
            icon: Truck,
            label: "General Suppliers",
            to: `${base}/store-management/suppliers`,
          };

  const stockReportLink =
    section === "SHELF"
      ? {
          icon: ChartColumn,
          label: "Shelf-Stock Report",
          to: `${base}/store-management/shelf-stock-report`,
        }
      : section === "COUNTER"
        ? {
            icon: ChartColumn,
            label: "Counter-Stock Report",
            to: `${base}/store-management/counter-stock-report`,
          }
        : {
            icon: ChartColumn,
            label: "Stock Report",
            to: `${base}/store-management/stock-report`,
          };

  return [
    itemLink,
    {
      icon: ClipboardList,
      label: "Requisitions",
      to: `${base}/store-management/requisitions`,
    },
    {
      icon: PackageCheck,
      label: "Store Requests",
      to: `${base}/store-management/requests`,
    },
    {
      icon: PackageMinus,
      label: "Store Returns",
      to: `${base}/store-management/returns`,
    },
    {
      icon: Package,
      label: "Stock",
      to: `${base}/store-management/stock`,
    },
    supplierLink,
    stockReportLink,
    settingsLink,
  ];
}

export function reportNav(base) {
  return [
    {
      icon: ChartColumn,
      label: "Counter-Stock Report",
      to: `${base}/store-management/counter-stock-report`,
    },
    {
      icon: ChartColumn,
      label: "Shelf-Stock Report",
      to: `${base}/store-management/shelf-stock-report`,
    },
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
