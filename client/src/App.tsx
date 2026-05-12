import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";

const Overview = lazy(() => import("./pages/Overview"));
const Models = lazy(() => import("./pages/Models"));
const Downloads = lazy(() => import("./pages/Downloads"));
const Hardware = lazy(() => import("./pages/Hardware"));
const Chat = lazy(() => import("./pages/Chat"));
const Activity = lazy(() => import("./pages/Activity"));
const Logs = lazy(() => import("./pages/Logs"));
const Info = lazy(() => import("./pages/Info"));
const SettingsRouteOpener = lazy(() => import("./components/SettingsRouteOpener"));

function RouteFallback() {
  return (
    <div className="main main-scroll">
      <p className="muted" style={{ padding: "1.5rem" }}>
        Loading…
      </p>
    </div>
  );
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Overview />} />
          <Route path="models" element={<Models />} />
          <Route path="chat" element={<Chat />} />
          <Route path="activity" element={<Activity />} />
          <Route path="hardware" element={<Hardware />} />
          <Route path="downloads" element={<Downloads />} />
          <Route path="logs" element={<Logs />} />
          <Route path="info" element={<Info />} />
          <Route path="settings" element={<SettingsRouteOpener />} />
          <Route path="metrics" element={<Navigate to="/hardware" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
