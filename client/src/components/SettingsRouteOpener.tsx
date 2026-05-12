import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useSettingsOverlay } from "../context/SettingsOverlayContext";

/** `/settings` opens the overlay then replaces URL with `/` so settings is not a persistent subpage. */
export default function SettingsRouteOpener() {
  const navigate = useNavigate();
  const { open } = useSettingsOverlay();
  useEffect(() => {
    open();
    navigate("/", { replace: true });
  }, [open, navigate]);
  return null;
}
