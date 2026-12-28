import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import Login from './pages/Login.jsx';
import DashboardLayout from './layouts/DashboardLayout.jsx';
import Overview from './pages/store/Overview.jsx';
import Inventory from './pages/store/Inventory.jsx';
import Reception from './pages/store/Reception.jsx';
import Photos from './pages/store/Photos.jsx';
import Showcase from './pages/store/Showcase.jsx';
import Customers from './pages/store/Customers.jsx';
import LabOverview from './pages/lab/LabOverview.jsx';
import Certificates from './pages/lab/Certificates.jsx';
import PrintPage from './pages/lab/PrintPage.jsx';
import SheetPage from './pages/lab/SheetPage.jsx';
import Finish from './pages/lab/Finish.jsx';
import Intake from './pages/lab/Intake.jsx';
import Clients from './pages/lab/Clients.jsx';
import Verify from './pages/lab/Verify.jsx';
import Scan from './pages/lab/Scan.jsx';
import Estimator from './pages/lab/Estimator.jsx';
import Reports from './pages/lab/Reports.jsx';
import Billing from './pages/lab/Billing.jsx';
import Administration from './pages/lab/Administration.jsx';
import PhotoInbox from './pages/lab/PhotoInbox.jsx';
import Account from './pages/lab/Account.jsx';
import CertificatePage from './pages/public/CertificatePage.jsx';
import VerifyReport from './pages/public/VerifyReport.jsx';
import ReportCard from './components/ReportCard.jsx';
import CardPage from './pages/public/CardPage.jsx';
import ViewCertificate from './pages/public/ViewCertificate.jsx';
import NotFound from './pages/public/NotFound.jsx';

/* Old server paths (bookmarks, printed QR codes) keep working. */
function Legacy({ to }) {
  const { search } = useLocation();
  return <Navigate replace to={to + search} />;
}
function LegacyFinish() {
  const { id } = useParams();
  const { search } = useLocation();
  return <Navigate replace to={`/dashboard/certs/finish/${id}${search}`} />;
}

function LegacyPrint() {
  const { list } = useParams();
  return <Navigate replace to={`/dashboard/print/${list}`} />;
}

/* "/" is the staff sign-in. The app never adds a query to it, so "/?id=..." is a link from the
   previous website. */
function Home() {
  return useLocation().search ? <NotFound /> : <Login />;
}

const LEGACY = {
  '/lab': 'lab', '/all': 'certs', '/receipts': 'intake', '/dumpusers': 'clients',
  '/scan': 'scan', '/tools': 'estimator', '/reports': 'reports', '/billing': 'billing',
  '/administration': 'administration', '/photos': 'photo-inbox', '/account': 'account',
};

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/cert/:certNo" element={<CertificatePage />} />
      <Route path="/card/:certNo" element={<CardPage />} />
      <Route path="/view/:certNo" element={<ViewCertificate />} />
      <Route path="/verify" element={<VerifyReport />} />
      <Route path="/verify-report" element={<VerifyReport />} />
      <Route path="/sample-card" element={<div className="rc-page"><ReportCard /></div>} />
      {Object.entries(LEGACY).map(([from, to]) => (
        <Route key={from} path={from} element={<Legacy to={`/dashboard/${to}`} />} />
      ))}
      <Route path="/lab/login" element={<Navigate replace to="/" />} />
      <Route path="/finish/:id" element={<LegacyFinish />} />
      <Route path="/print/:list" element={<LegacyPrint />} />
      <Route path="/print-sheets/:list" element={<SheetPage />} />

      <Route path="/dashboard" element={<DashboardLayout />}>
        <Route index element={<Overview />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="reception" element={<Reception />} />
        <Route path="photos" element={<Photos />} />
        <Route path="showcase" element={<Showcase />} />
        <Route path="customers" element={<Customers />} />
        <Route path="activity" element={<Navigate replace to="/dashboard/administration?tab=activity" />} />
        <Route path="lab" element={<LabOverview />} />
        <Route path="certs" element={<Certificates />} />
        <Route path="certs/finish/:id" element={<Finish />} />
        <Route path="print/:list" element={<PrintPage />} />
        <Route path="intake" element={<Intake />} />
        <Route path="clients" element={<Clients />} />
        <Route path="verify" element={<Verify />} />
        <Route path="scan" element={<Scan />} />
        <Route path="estimator" element={<Estimator />} />
        <Route path="reports" element={<Reports />} />
        <Route path="billing" element={<Billing />} />
        <Route path="administration" element={<Administration />} />
        <Route path="photo-inbox" element={<PhotoInbox />} />
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate replace to="/dashboard" />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
