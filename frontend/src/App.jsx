import { lazy, Suspense } from "react";
import { Boxes, ShoppingBasket, Truck } from "lucide-react";
import { Navigate, Route, Routes } from "react-router-dom";
import { GuestOnly, RequireAuth, RoleSection } from "./components/guards";
import { FullPageLoader } from "./components/ui";
import { useAuth } from "./context/AuthContext";
import { roleBase } from "./lib/api";
import {
  preferredStoreSection,
  useFeatureSections,
} from "./lib/sections";
import { LAST_STORE_SECTION_KEY } from "./lib/storeNav";
import DashboardRedirect from "./pages/dashboard";
import RoleDashboard from "./pages/dashboard/RoleDashboard";
import Login from "./pages/Login";

// Route-level code splitting — every page loads its own chunk on demand
// instead of shipping a single ~1 MB bundle on first paint. Login,
// the dashboard redirect and the role dashboard stay eager: they are
// every session's entry path.
const AccountsClientDetail = lazy(() => import("./pages/AccountsClientDetail"));
const AccountsClients = lazy(() => import("./pages/AccountsClients"));
const AccountsCredits = lazy(() => import("./pages/AccountsCredits"));
const AccountsExpenses = lazy(() => import("./pages/AccountsExpenses"));
const AccountsReportDetail = lazy(() => import("./pages/AccountsReportDetail"));
const AccountsReports = lazy(() => import("./pages/AccountsReports"));
const AccountsSupplierDetail = lazy(() => import("./pages/AccountsSupplierDetail"));
const AccountsSuppliers = lazy(() => import("./pages/AccountsSuppliers"));
const AccountsTraderDetail = lazy(() => import("./pages/AccountsTraderDetail"));
const AccountsTraders = lazy(() => import("./pages/AccountsTraders"));
const AccountsTill = lazy(() => import("./pages/AccountsTill"));
const AccountsTillSession = lazy(() => import("./pages/AccountsTillSession"));
const AccountsTillSessionReport = lazy(
  () => import("./pages/AccountsTillSessionReport")
);
const Analytics = lazy(() => import("./pages/Analytics"));
const AnalyticsCredits = lazy(() => import("./pages/AnalyticsCredits"));
const AnalyticsEmployees = lazy(() => import("./pages/AnalyticsEmployees"));
const AnalyticsExpenses = lazy(() => import("./pages/AnalyticsExpenses"));
const AnalyticsGifts = lazy(() => import("./pages/AnalyticsGifts"));
const AnalyticsItems = lazy(() => import("./pages/AnalyticsItems"));
const AnalyticsRevenue = lazy(() => import("./pages/AnalyticsRevenue"));
const AnalyticsSales = lazy(() => import("./pages/AnalyticsSales"));
const AnalyticsTime = lazy(() => import("./pages/AnalyticsTime"));
const BranchDashboard = lazy(() => import("./pages/BranchDashboard"));
const BranchReceipts = lazy(() => import("./pages/BranchReceipts"));
const Communications = lazy(() => import("./pages/Communications"));
const CommunicationDrafts = lazy(() =>
  import("./pages/CommunicationDrafts")
);
const CommunicationSettings = lazy(() =>
  import("./pages/CommunicationSettings")
);
const Deliveries = lazy(() => import("./pages/Deliveries"));
const EmployeePermissions = lazy(() => import("./pages/EmployeePermissions"));
const HrManagement = lazy(() => import("./pages/HrManagement"));
const HrPermissions = lazy(() => import("./pages/HrPermissions"));
const ItemManagement = lazy(() => import("./pages/ItemManagement"));
const Kra = lazy(() => import("./pages/Kra"));
const KraEmployees = lazy(() => import("./pages/KraEmployees"));
const KraExpenses = lazy(() => import("./pages/KraExpenses"));
const KraReceipts = lazy(() => import("./pages/KraReceipts"));
const KraRevenue = lazy(() => import("./pages/KraRevenue"));
const KraSales = lazy(() => import("./pages/KraSales"));
const KraSettings = lazy(() => import("./pages/KraSettings"));
const KraDataSettings = lazy(() => import("./pages/KraDataSettings"));
const MyBranches = lazy(() => import("./pages/MyBranches"));
const NotFound = lazy(() => import("./pages/NotFound"));
const PurchaseReport = lazy(() => import("./pages/PurchaseReport"));
const Pending = lazy(() => import("./pages/Pending"));
const PayrollSettings = lazy(() => import("./pages/PayrollSettings"));
const PayrollEmployees = lazy(() => import("./pages/PayrollEmployees"));
const PayrollPayItems = lazy(() => import("./pages/PayrollPayItems"));
const PayrollTax = lazy(() => import("./pages/PayrollTax"));
const PayrollRuns = lazy(() => import("./pages/PayrollRuns"));
const PayrollRunDetail = lazy(() => import("./pages/PayrollRunDetail"));
const PayrollPortal = lazy(() => import("./pages/PayrollPortal"));
const PayslipReport = lazy(() => import("./pages/PayslipReport"));
const EmployeePayroll = lazy(() => import("./pages/EmployeePayroll"));
const ReceiptDetail = lazy(() => import("./pages/ReceiptDetail"));
const Receipts = lazy(() => import("./pages/Receipts"));
const ProductionDetail = lazy(() => import("./pages/ProductionDetail"));
const ProductionManagement = lazy(() => import("./pages/ProductionManagement"));
const ProductionReport = lazy(() => import("./pages/ProductionReport"));
const ProductionRequests = lazy(() => import("./pages/ProductionRequests"));
const ProductionReturns = lazy(() => import("./pages/ProductionReturns"));
const ProductionAnalytics = lazy(() => import("./pages/ProductionAnalytics"));
const ProductionStore = lazy(() => import("./pages/ProductionStore"));
const ProductionSettings = lazy(() => import("./pages/ProductionSettings"));
const Profile = lazy(() => import("./pages/Profile"));
const Requisitions = lazy(() => import("./pages/Requisitions"));
const RequisitionsReport = lazy(() => import("./pages/RequisitionsReport"));
const RiderPortal = lazy(() => import("./pages/RiderPortal"));
const RiderDelivered = lazy(() => import("./pages/RiderDelivered"));
const SerialTracking = lazy(() => import("./pages/SerialTracking"));
const Signup = lazy(() => import("./pages/Signup"));
const Stock = lazy(() => import("./pages/Stock"));
const StockMovementReport = lazy(() => import("./pages/StockMovementReport"));
const StockOverview = lazy(() => import("./pages/StockOverview"));
const StockReport = lazy(() => import("./pages/StockReport"));
const StockSettings = lazy(() => import("./pages/StockSettings"));
const StockTake = lazy(() => import("./pages/StockTake"));
const StoreManagement = lazy(() => import("./pages/StoreManagement"));
const StoreRequests = lazy(() => import("./pages/StoreRequests"));
const StoreReturns = lazy(() => import("./pages/StoreReturns"));
const Suppliers = lazy(() => import("./pages/Suppliers"));
const VerifyReceipt = lazy(() => import("./pages/VerifyReceipt"));
const ClientPortal = lazy(() => import("./pages/ClientPortal"));

function DashboardByRole() {
  const { user } = useAuth();
  // Riders have no section access — their dashboard is their portal.
  if (user.role === "BRANCH_RIDER") return <RiderPortal />;
  return <RoleDashboard role={user.role} />;
}

function StockRedirect() {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const last = sessionStorage.getItem(LAST_STORE_SECTION_KEY);
  return (
    <Navigate
      to={`${roleBase(user)}/store-management/${preferredStoreSection(
        feats,
        last
      ).toLowerCase()}-stock`}
      replace
    />
  );
}

function StockReportRedirect() {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const last = sessionStorage.getItem(LAST_STORE_SECTION_KEY);
  return (
    <Navigate
      to={`${roleBase(user)}/store-management/${preferredStoreSection(
        feats,
        last
      ).toLowerCase()}-stock-report`}
      replace
    />
  );
}

export default function App() {
  return (
    <Suspense fallback={<FullPageLoader />}>
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/pending" element={<RequireAuth><Pending /></RequireAuth>} />
      <Route
        path="/verify/:code"
        element={<RequireAuth><VerifyReceipt /></RequireAuth>}
      />
      {/* Public client account — the {portal} SMS link. No auth: the
          192-bit URL token is the credential. */}
      <Route path="/portal/:token" element={<ClientPortal />} />
      <Route path="/portal/:token/doc/:docId" element={<ClientPortal />} />
      <Route path="/dashboard" element={<RequireAuth><DashboardRedirect /></RequireAuth>} />
      <Route path="/branch/:branchId" element={<BranchDashboard />} />
      <Route
        path="/branch/:branchId/receipts"
        element={<BranchReceipts />}
      />
      <Route path="/:role" element={<RoleSection />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<DashboardByRole />} />
        <Route path="delivered" element={<RiderDelivered />} />
        <Route path="my-branches" element={<MyBranches />} />
        <Route path="my-branches/:branchId" element={<BranchDashboard />} />
        <Route
          path="my-branches/:branchId/receipts"
          element={<BranchReceipts />}
        />
        <Route path="deliveries" element={<Deliveries />} />
        <Route path="communications" element={<Communications />} />
        <Route
          path="communications/compose"
          element={<Communications openCompose />}
        />
        <Route
          path="communication-drafts"
          element={<CommunicationDrafts />}
        />
        <Route
          path="communication-settings"
          element={<CommunicationSettings />}
        />
        <Route path="hr-management" element={<HrManagement />} />
        <Route
          path="hr-management/permissions"
          element={<HrPermissions />}
        />
        <Route
          path="hr-management/permissions/:userId"
          element={<EmployeePermissions />}
        />
        <Route
          path="hr-management/payroll"
          element={<PayrollSettings />}
        />
        <Route
          path="hr-management/payroll/employees"
          element={<PayrollEmployees />}
        />
        <Route
          path="hr-management/payroll/pay-items"
          element={<PayrollPayItems />}
        />
        <Route
          path="hr-management/payroll/tax"
          element={<PayrollTax />}
        />
        <Route
          path="hr-management/payroll/runs"
          element={<PayrollRuns />}
        />
        <Route
          path="hr-management/payroll/runs/:runId"
          element={<PayrollRunDetail />}
        />
        <Route
          path="hr-management/payroll/portal"
          element={<PayrollPortal />}
        />
        <Route
          path="hr-management/payroll/payslip-report"
          element={<PayslipReport />}
        />
        <Route
          path="hr-management/payroll/portal/:userId"
          element={<EmployeePayroll />}
        />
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
          path="store-management/returns"
          element={<StoreReturns />}
        />
        <Route
          path="store-management/stock"
          element={<StockRedirect />}
        />
        <Route
          path="store-management/counter-stock"
          element={<StockOverview section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-stock"
          element={<StockOverview section="SHELF" />}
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
          path="store-management/counter-serial-tracking"
          element={<SerialTracking section="COUNTER" />}
        />
        <Route
          path="store-management/counter-serial-tracking/:itemId"
          element={<SerialTracking section="COUNTER" />}
        />
        <Route
          path="store-management/shelf-serial-tracking"
          element={<SerialTracking section="SHELF" />}
        />
        <Route
          path="store-management/shelf-serial-tracking/:itemId"
          element={<SerialTracking section="SHELF" />}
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
          path="production-management/returns"
          element={<ProductionReturns />}
        />
        <Route
          path="production-management/requisitions"
          element={<Requisitions production />}
        />
        <Route
          path="production-management/analytics"
          element={<ProductionAnalytics />}
        />
        <Route
          path="production-management/product-stock-in"
          element={<Navigate to="../analytics" replace />}
        />
        <Route
          path="production-management/store"
          element={<ProductionStore />}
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
        <Route
          path="accounts"
          element={<Navigate to="till" replace />}
        />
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
        <Route path="accounts/traders" element={<AccountsTraders />} />
        <Route
          path="accounts/traders/:id"
          element={<AccountsTraderDetail />}
        />
        <Route path="accounts/credits" element={<AccountsCredits />} />
        <Route path="accounts/expenses" element={<AccountsExpenses />} />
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
        <Route
          path="accounts/till/:id/report"
          element={<AccountsTillSessionReport />}
        />
        <Route path="kra" element={<Kra />} />
        <Route path="kra/employees" element={<KraEmployees />} />
        <Route path="kra/expenses" element={<KraExpenses />} />
        <Route path="kra/receipts" element={<KraReceipts />} />
        <Route path="kra/revenue" element={<KraRevenue />} />
        <Route path="kra/sales" element={<KraSales />} />
        <Route path="kra/settings" element={<KraSettings />} />
        <Route path="kra/data-settings" element={<KraDataSettings />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="analytics/sales" element={<AnalyticsSales />} />
        <Route path="analytics/revenue" element={<AnalyticsRevenue />} />
        <Route path="analytics/credits" element={<AnalyticsCredits />} />
        <Route path="analytics/gifts" element={<AnalyticsGifts />} />
        <Route
          path="analytics/expenses"
          element={<AnalyticsExpenses />}
        />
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
    </Suspense>
  );
}
