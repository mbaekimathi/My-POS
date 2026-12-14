import { Boxes, ShoppingBasket, Truck } from "lucide-react";
import { Navigate, Route, Routes } from "react-router-dom";
import { GuestOnly, RequireAuth, RoleSection } from "./components/guards";
import { useAuth } from "./context/AuthContext";
import { roleBase } from "./lib/api";
import { LAST_STORE_SECTION_KEY } from "./lib/storeNav";
import DashboardRedirect from "./pages/dashboard";
import RoleDashboard from "./pages/dashboard/RoleDashboard";
import Accounts from "./pages/Accounts";
import AccountsClientDetail from "./pages/AccountsClientDetail";
import AccountsClients from "./pages/AccountsClients";
import AccountsCredits from "./pages/AccountsCredits";
import AccountsReportDetail from "./pages/AccountsReportDetail";
import AccountsReports from "./pages/AccountsReports";
import AccountsSupplierDetail from "./pages/AccountsSupplierDetail";
import AccountsSuppliers from "./pages/AccountsSuppliers";
import AccountsTill from "./pages/AccountsTill";
import AccountsTillSession from "./pages/AccountsTillSession";
import Analytics from "./pages/Analytics";
import AnalyticsEmployees from "./pages/AnalyticsEmployees";
import AnalyticsItems from "./pages/AnalyticsItems";
import AnalyticsRevenue from "./pages/AnalyticsRevenue";
import AnalyticsSales from "./pages/AnalyticsSales";
import AnalyticsTime from "./pages/AnalyticsTime";
import BranchDashboard from "./pages/BranchDashboard";
import BranchReceipts from "./pages/BranchReceipts";
import HrManagement from "./pages/HrManagement";
import ItemManagement from "./pages/ItemManagement";
import Kra from "./pages/Kra";
import KraSettings from "./pages/KraSettings";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import MyBranches from "./pages/MyBranches";
import NotFound from "./pages/NotFound";
import PurchaseReport from "./pages/PurchaseReport";
import Pending from "./pages/Pending";
import ReceiptDetail from "./pages/ReceiptDetail";
import Receipts from "./pages/Receipts";
import ProductionDetail from "./pages/ProductionDetail";
import ProductionManagement from "./pages/ProductionManagement";
import ProductionReport from "./pages/ProductionReport";
import ProductionRequests from "./pages/ProductionRequests";
import ProductionStockIn from "./pages/ProductionStockIn";
import ProductionSettings from "./pages/ProductionSettings";
import Profile from "./pages/Profile";
import Requisitions from "./pages/Requisitions";
import RequisitionsReport from "./pages/RequisitionsReport";
import Signup from "./pages/Signup";
import Stock from "./pages/Stock";
import StockMovementReport from "./pages/StockMovementReport";
import StockReport from "./pages/StockReport";
import StockSettings from "./pages/StockSettings";
import StockTake from "./pages/StockTake";
import StoreManagement from "./pages/StoreManagement";
import StoreRequests from "./pages/StoreRequests";
import Suppliers from "./pages/Suppliers";

function DashboardByRole() {
  const { user } = useAuth();
  return <RoleDashboard role={user.role} />;
}

function StockRedirect() {
  const { user } = useAuth();
  const last = sessionStorage.getItem(LAST_STORE_SECTION_KEY);
  return (
    <Navigate
      to={`${roleBase(user)}/store-management/${
        last === "SHELF" ? "shelf" : "counter"
      }-stock-in`}
      replace
    />
  );
}

function StockReportRedirect() {
  const { user } = useAuth();
  const last = sessionStorage.getItem(LAST_STORE_SECTION_KEY);
  return (
    <Navigate
      to={`${roleBase(user)}/store-management/${
        last === "SHELF" ? "shelf" : "counter"
      }-stock-report`}
      replace
    />
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/pending" element={<RequireAuth><Pending /></RequireAuth>} />
      <Route path="/dashboard" element={<RequireAuth><DashboardRedirect /></RequireAuth>} />
      <Route path="/branch/:branchId" element={<BranchDashboard />} />
      <Route
        path="/branch/:branchId/receipts"
        element={<BranchReceipts />}
      />
      <Route path="/:role" element={<RoleSection />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<DashboardByRole />} />
        <Route path="my-branches" element={<MyBranches />} />
        <Route path="my-branches/:branchId" element={<BranchDashboard />} />
        <Route
          path="my-branches/:branchId/receipts"
          element={<BranchReceipts />}
        />
        <Route path="hr-management" element={<HrManagement />} />
        <Route path="store-management" element={<StoreManagement />} />
        <Route
          path="store-management/counter-items"
          element={
            <ItemManagement
              section="COUNTER"
              title="Counter Item Management"
              icon={ShoppingBasket}
              blurb="Register items sold over the counter, organized by category."
            />
          }
        />
        <Route
          path="store-management/requisitions"
          element={<Requisitions />}
        />
        <Route
          path="store-management/requests"
          element={<StoreRequests />}
        />
        <Route
          path="store-management/stock"
          element={<StockRedirect />}
        />
        <Route
          path="store-management/counter-stock-settings"
          element={<StockSettings section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-stock-settings"
          element={<StockSettings section="SHELF" />}
        />
        <Route
          path="store-management/counter-stock-in"
          element={<Stock action="STOCK_IN" section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-stock-in"
          element={<Stock action="STOCK_IN" section="SHELF" />}
        />
        <Route
          path="store-management/counter-stock-out"
          element={<Stock action="STOCK_OUT" section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-stock-out"
          element={<Stock action="STOCK_OUT" section="SHELF" />}
        />
        <Route
          path="store-management/counter-trade"
          element={<Stock action="TRADE" section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-trade"
          element={<Stock action="TRADE" section="SHELF" />}
        />
        <Route
          path="store-management/counter-transfer"
          element={<Stock action="TRANSFER" section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-transfer"
          element={<Stock action="TRANSFER" section="SHELF" />}
        />
        <Route
          path="store-management/counter-stock-take"
          element={<StockTake section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-stock-take"
          element={<StockTake section="SHELF" />}
        />
        <Route
          path="store-management/stock-report"
          element={<StockReportRedirect />}
        />
        <Route
          path="store-management/counter-stock-report"
          element={<StockReport section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-stock-report"
          element={<StockReport section="SHELF" />}
        />
        <Route
          path="store-management/requisitions-report"
          element={<RequisitionsReport />}
        />
        <Route
          path="store-management/purchase-report"
          element={<PurchaseReport />}
        />
        <Route
          path="store-management/stock-movement-report"
          element={<StockMovementReport />}
        />
        <Route
          path="store-management/shelf-items"
          element={
            <ItemManagement
              section="SHELF"
              title="Shelf Item Management"
              icon={Boxes}
              blurb="Register items kept on shelves, organized by category."
            />
          }
        />
        <Route
          path="store-management/suppliers"
          element={
            <Suppliers
              section="ALL"
              title="General Suppliers"
              icon={Truck}
              blurb="All supplier accounts and the items they supplied."
            />
          }
        />
        <Route
          path="store-management/counter-suppliers"
          element={
            <Suppliers
              section="COUNTER"
              title="Counter Suppliers"
              icon={Truck}
              blurb="Supplier accounts that delivered counter items."
            />
          }
        />
        <Route
          path="store-management/shelf-suppliers"
          element={
            <Suppliers
              section="SHELF"
              title="Shelf Suppliers"
              icon={Truck}
              blurb="Supplier accounts that delivered shelf items."
            />
          }
        />
        <Route path="production-management" element={<ProductionManagement />} />
        <Route
          path="production-management/report"
          element={<ProductionReport />}
        />
        <Route
          path="production-management/requests"
          element={<ProductionRequests />}
        />
        <Route
          path="production-management/product-stock-in"
          element={<ProductionStockIn />}
        />
        <Route
          path="production-management/settings"
          element={<ProductionSettings />}
        />
        <Route
          path="production-management/shelf/:itemId"
          element={<ProductionDetail section="SHELF" />}
        />
        <Route
          path="production-management/counter/:itemId"
          element={<ProductionDetail section="COUNTER" />}
        />
        <Route path="accounts" element={<Accounts />} />
        <Route path="accounts/clients" element={<AccountsClients />} />
        <Route
          path="accounts/clients/:id"
          element={<AccountsClientDetail />}
        />
        <Route
          path="accounts/suppliers"
          element={<AccountsSuppliers />}
        />
        <Route
          path="accounts/suppliers/:id"
          element={<AccountsSupplierDetail />}
        />
        <Route path="accounts/credits" element={<AccountsCredits />} />
        <Route path="accounts/reports" element={<AccountsReports />} />
        <Route
          path="accounts/reports/:date"
          element={<AccountsReportDetail />}
        />
        <Route path="accounts/receipts" element={<Receipts />} />
        <Route
          path="accounts/receipts/:id"
          element={<ReceiptDetail />}
        />
        <Route path="accounts/till" element={<AccountsTill />} />
        <Route
          path="accounts/till/:id"
          element={<AccountsTillSession />}
        />
        <Route path="kra" element={<Kra />} />
        <Route path="kra/settings" element={<KraSettings />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="analytics/sales" element={<AnalyticsSales />} />
        <Route path="analytics/revenue" element={<AnalyticsRevenue />} />
        <Route path="analytics/items" element={<AnalyticsItems />} />
        <Route
          path="analytics/employees"
          element={<AnalyticsEmployees />}
        />
        <Route path="analytics/time" element={<AnalyticsTime />} />
        <Route path="profile" element={<Profile />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
