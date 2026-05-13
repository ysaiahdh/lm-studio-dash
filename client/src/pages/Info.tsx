import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Gauge,
  LayoutDashboard,
  Server,
  Settings,
  Shield,
  Shapes,
  type LucideIcon,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { useSettingsOverlay } from "../context/SettingsOverlayContext";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { PageSection } from "../components/page-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableColumnHint } from "@/components/TableColumnHint";
import * as tcol from "../lib/tableColumnHints";

type Meta = { serverVersion: string; node: string; platform: string };

type ConfigSnapshot = {
  listenHost: string;
  listenPort: number;
  dashboardLocalUrl: string;
  dashboardLanUrls: string[];
  proxyLocalUrl: string | null;
  proxyLanUrls: string[] | null;
  lmBaseUrl: string;
  retentionDays: number;
  proxyEnabled: boolean;
  proxyPort: number | null;
};

function MetaSkeleton() {
  return (
    <div
      className="space-y-2 py-1"
      aria-busy="true"
      aria-label="Loading build metadata"
    >
      {[1, 2, 3].map((i) => (
        <div key={i} className="h-9 animate-pulse rounded-md bg-muted/60" />
      ))}
    </div>
  );
}

function SnapshotSkeleton() {
  return (
    <div
      className="grid gap-2 sm:grid-cols-2"
      aria-busy="true"
      aria-label="Loading server snapshot"
    >
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="h-16 animate-pulse rounded-lg bg-muted/50" />
      ))}
    </div>
  );
}

function CopyValueButton({ label, value }: { label: string; value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
      title={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1600);
        });
      }}
    >
      {ok ? (
        <Check className="h-3.5 w-3.5 text-emerald-500" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      <span className="sr-only">Copy {label}</span>
    </Button>
  );
}

export default function Info() {
  const { open: openSettings } = useSettingsOverlay();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [snapshot, setSnapshot] = useState<ConfigSnapshot | null>(null);
  const [metaErr, setMetaErr] = useState<string | null>(null);
  const [snapErr, setSnapErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const results = await Promise.allSettled([
        apiFetch<Meta>("/api/meta"),
        apiFetch<ConfigSnapshot>("/api/config").then((c) => ({
          listenHost: c.listenHost,
          listenPort: c.listenPort,
          dashboardLocalUrl: c.dashboardLocalUrl,
          dashboardLanUrls: c.dashboardLanUrls,
          proxyLocalUrl: c.proxyLocalUrl,
          proxyLanUrls: c.proxyLanUrls,
          lmBaseUrl: c.lmBaseUrl,
          retentionDays: c.retentionDays,
          proxyEnabled: c.proxyEnabled,
          proxyPort: c.proxyPort,
        })),
      ]);
      if (cancelled) return;
      const [m, s] = results;
      if (m.status === "fulfilled") setMeta(m.value);
      else
        setMetaErr(
          m.reason instanceof Error ? m.reason.message : String(m.reason),
        );
      if (s.status === "fulfilled") setSnapshot(s.value);
      else
        setSnapErr(
          s.reason instanceof Error ? s.reason.message : String(s.reason),
        );
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const quickLinks: {
    to: string;
    label: string;
    icon: LucideIcon;
    end?: boolean;
  }[] = [
    { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
    { to: "/models", label: "Models", icon: Shapes },
    { to: "/logs", label: "Logs", icon: BookOpen },
  ];

  return (
    <div className="info-page mx-auto w-full space-y-8 px-4 py-6 md:px-6 md:py-8">
      <header className="relative overflow-hidden rounded-2xl border border-border/45 bg-gradient-to-br from-muted/[0.06] via-background to-muted/[0.04] p-6 shadow-none md:p-8">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-primary/5 blur-3xl"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -bottom-20 -left-16 h-52 w-52 rounded-full bg-cyan-500/5 blur-3xl"
          aria-hidden
        />
        <div className="relative">
          <p className="font-display text-[0.65rem] font-bold uppercase tracking-[0.2em] text-muted-foreground">
            Documentation
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl">
            LM Studio Dash
          </h2>
          <p className="mt-3 w-full text-pretty text-sm leading-relaxed text-muted-foreground md:text-[0.95rem]">
            Local companion for LM Studio: models, telemetry, optional proxy for
            token accounting, and logs. Unofficial; the server shells out to{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.8em] text-foreground">
              lms
            </code>{" "}
            so behavior stays aligned with the CLI where possible.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {quickLinks.map(({ to, label, icon: Icon, end }) => (
              <Button
                key={to}
                variant="secondary"
                size="sm"
                className="h-8 gap-1.5 rounded-full px-3"
                asChild
              >
                <NavLink to={to} end={end}>
                  <Icon className="h-3.5 w-3.5 opacity-80" />
                  {label}
                </NavLink>
              </Button>
            ))}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8 gap-1.5 rounded-full px-3"
              onClick={() => openSettings()}
            >
              <Settings className="h-3.5 w-3.5 opacity-80" />
              Settings
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1 rounded-full px-3"
              asChild
            >
              <a
                href="https://lmstudio.ai/"
                target="_blank"
                rel="noopener noreferrer"
              >
                LM Studio
                <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
              </a>
            </Button>
          </div>
        </div>
      </header>

      <div className="grid gap-8 lg:grid-cols-2">
        <PageSection
          className="rounded-xl border border-border/40 bg-muted/[0.03] p-5 md:p-6"
          heading="h3"
          title="Open this dashboard"
          helpContent={help.infoLocalUrl}
          helpLabel="Local URL"
        >
            {snapErr && <p className="text-sm text-destructive">{snapErr}</p>}
            {!snapshot && !snapErr && <SnapshotSkeleton />}
            {snapshot && (
              <div className="mt-3 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                      This machine (loopback)
                    </p>
                    <p className="mt-1 break-all font-mono text-sm font-medium text-foreground">
                      {snapshot.dashboardLocalUrl}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      When the server binds all interfaces, this uses{" "}
                      <code className="rounded bg-muted px-1 font-mono text-[0.65rem]">
                        127.0.0.1
                      </code>{" "}
                      so you can paste it on this Mac or PC.
                    </p>
                  </div>
                  <CopyValueButton
                    label="dashboard URL"
                    value={snapshot.dashboardLocalUrl}
                  />
                </div>
                <div className="border-t border-border/60 pt-4">
                  <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                    LAN (IPv4) from this host
                  </p>
                  {snapshot.dashboardLanUrls.length === 0 ? (
                    <p className="mt-2 text-sm text-muted-foreground">
                      No non-loopback IPv4 detected (offline or unusual network
                      layout).
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {snapshot.dashboardLanUrls.map((url) => (
                        <li
                          key={url}
                          className="flex flex-wrap items-start gap-2"
                        >
                          <span className="min-w-0 flex-1 break-all font-mono text-xs font-medium text-foreground">
                            {url}
                          </span>
                          <CopyValueButton label="LAN URL" value={url} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
        </PageSection>

        <PageSection
          className="rounded-xl border border-border/40 bg-muted/[0.03] p-5 md:p-6"
          heading="h3"
          title="What you can do here"
          helpContent={help.infoAbout}
          helpLabel="About this page"
        >
            <ul className="mt-1 space-y-2.5 text-sm text-muted-foreground">
              <li className="flex gap-2.5">
                <Gauge
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                  aria-hidden
                />
                <span>
                  Watch throughput, VRAM, and sampler health on Overview and
                  Hardware.
                </span>
              </li>
              <li className="flex gap-2.5">
                <Shapes
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                  aria-hidden
                />
                <span>
                  On Models: pull from Hugging Face, browse disk, load with
                  server-built flags, and unload when done.
                </span>
              </li>
              <li className="flex gap-2.5">
                <Server
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                  aria-hidden
                />
                <span>
                  Stream logs, tune proxy and live preview modes, and lock down
                  reads with an API key.
                </span>
              </li>
            </ul>
        </PageSection>

        <PageSection
          className="rounded-xl border border-border/40 bg-muted/[0.03] p-5 md:p-6 lg:col-span-2"
          heading="h3"
          title="Server snapshot"
          helpContent={help.infoSnapshot}
          helpLabel="About this snapshot"
        >
            {snapErr && <p className="text-sm text-destructive">{snapErr}</p>}
            {!snapshot && !snapErr && <SnapshotSkeleton />}
            {snapshot && (
              <div className="mt-1 grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                  <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                    Listen
                  </p>
                  <p className="mt-1 font-mono text-sm font-medium text-foreground">
                    {snapshot.listenHost}:{snapshot.listenPort}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                  <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                    LM base URL
                  </p>
                  <p className="mt-1 break-all font-mono text-xs leading-snug text-foreground">
                    {snapshot.lmBaseUrl}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                  <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                    Metrics DB
                  </p>
                  <p className="mt-1 text-sm text-foreground">
                    Rolling window{" "}
                    <span className="font-semibold tabular-nums">
                      {snapshot.retentionDays}
                    </span>{" "}
                    day
                    {snapshot.retentionDays === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                  <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                    Proxy
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Badge
                      variant={snapshot.proxyEnabled ? "default" : "secondary"}
                      className="text-[0.65rem]"
                    >
                      {snapshot.proxyEnabled ? "On" : "Off"}
                    </Badge>
                    {snapshot.proxyEnabled && snapshot.proxyPort != null && (
                      <span className="font-mono text-xs text-muted-foreground">
                        :{snapshot.proxyPort}
                      </span>
                    )}
                  </div>
                  {snapshot.proxyEnabled && snapshot.proxyLocalUrl ? (
                    <p className="mt-2 break-all font-mono text-[0.7rem] text-muted-foreground">
                      {snapshot.proxyLocalUrl}
                    </p>
                  ) : null}
                </div>
              </div>
            )}
        </PageSection>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <PageSection
          className="rounded-xl border border-l-[3px] border-border/40 border-l-primary/60 bg-muted/[0.03] p-5 md:p-6"
          heading="h3"
          title="Security and scope"
          helpContent={help.infoSecurity}
          helpLabel="Security notes"
          emphasis
        >
            <ul className="mt-1 space-y-2.5 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <Shield
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary/90"
                  aria-hidden
                />
                <span>
                  Treat the dashboard like any admin UI: bind to{" "}
                  <code className="rounded bg-muted px-1 font-mono text-xs">
                    127.0.0.1
                  </code>{" "}
                  unless you intentionally expose it on your LAN.
                </span>
              </li>
              <li>
                When{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  API_KEY
                </code>{" "}
                is set, mutating routes expect{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  X-API-Key
                </code>{" "}
                unless the server injects it for loopback or typical private LAN
                clients (disabled via{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY=false
                </code>
                ). With no{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  API_KEY
                </code>
                , mutations are allowed from any client that can reach the port
                — bind to{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  127.0.0.1
                </code>{" "}
                or firewall accordingly. Reads can be locked with{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  REQUIRE_API_KEY_FOR_READS
                </code>
                .
              </li>
              <li>
                Live log streams and proxy full preview modes may capture model
                output; align keys and network posture with your threat model.
              </li>
            </ul>
        </PageSection>

        <PageSection
          className="rounded-xl border border-border/40 bg-muted/[0.03] p-5 md:p-6"
          heading="h3"
          title="Data retention"
          helpContent={help.infoRetention}
          helpLabel="Retention"
        >
            <div className="mt-1 flex gap-3">
              <Cpu
                className="h-5 w-5 shrink-0 text-muted-foreground"
                aria-hidden
              />
              <p className="text-sm leading-relaxed text-muted-foreground">
                Metrics and completion observations live in a local SQLite
                database next to the server, pruned on a rolling window (see{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  METRICS_RETENTION_DAYS
                </code>{" "}
                in server config). Live activity buffers are in-memory only.
              </p>
            </div>
        </PageSection>
      </div>

      <PageSection
        className="rounded-xl border border-border/40 bg-muted/[0.03] p-5 md:p-6"
        heading="h3"
        title="Build metadata"
        helpContent={help.infoMeta}
        helpLabel="Version metadata"
        emphasis
      >
          {metaErr && <p className="text-sm text-destructive">{metaErr}</p>}
          {!meta && !metaErr && <MetaSkeleton />}
          {meta && (
            <>
              <p className="text-sm text-muted-foreground">
                Same process serves the UI; endpoint{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">
                  GET /api/meta
                </code>
                .
              </p>
              <Separator className="my-4" />
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-[140px] text-muted-foreground">
                      <TableColumnHint hint={tcol.infoFieldHint}>
                        Field
                      </TableColumnHint>
                    </TableHead>
                    <TableHead className="text-muted-foreground">
                      <TableColumnHint hint={tcol.infoValueHint}>
                        Value
                      </TableColumnHint>
                    </TableHead>
                    <TableHead className="w-14 text-right text-muted-foreground">
                      <TableColumnHint hint={tcol.infoCopyHint} align="right">
                        Copy
                      </TableColumnHint>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(
                    [
                      { label: "Server package", value: meta.serverVersion },
                      { label: "Node", value: meta.node },
                      { label: "Platform", value: meta.platform },
                    ] as const
                  ).map((row) => (
                    <TableRow key={row.label}>
                      <TableCell className="align-middle text-sm font-medium text-foreground">
                        {row.label}
                      </TableCell>
                      <TableCell className="align-middle font-mono text-xs text-muted-foreground">
                        {row.value}
                      </TableCell>
                      <TableCell className="align-middle text-right">
                        <CopyValueButton label={row.label} value={row.value} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
      </PageSection>
    </div>
  );
}
