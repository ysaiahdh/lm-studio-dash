import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import Overview from "./pages/Overview";
import Models from "./pages/Models";
import Downloads from "./pages/Downloads";
import Hardware from "./pages/Hardware";
import Activity from "./pages/Activity";
import Logs from "./pages/Logs";
import Info from "./pages/Info";
import Settings from "./pages/Settings";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Overview />} />
        <Route path="models" element={<Models />} />
        <Route path="activity" element={<Activity />} />
        <Route path="hardware" element={<Hardware />} />
        <Route path="downloads" element={<Downloads />} />
        <Route path="logs" element={<Logs />} />
        <Route path="info" element={<Info />} />
        <Route path="settings" element={<Settings />} />
        <Route path="metrics" element={<Navigate to="/hardware" replace />} />
      </Route>
    </Routes>
  );
}
