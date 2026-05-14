import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  LayoutDashboard,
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

function ConnectionSkeleton() {
  return (
    <div
      className="space-y-6 py-1"
      aria-busy="true"
      aria-label="Loading connection details"
    >
      <div className="h-12 animate-pulse rounded-md bg-muted/50" />
      <div className="h-px bg-border/50" />
      <div className="h-20 animate-pulse rounded-md bg-muted/40" />
      <div className="h-px bg-border/50" />
      <div className="grid gap-3 sm:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-14 animate-pulse rounded-md bg-muted/35" />
        ))}
      </div>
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

  const navLink =
    "text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground transition-colors hover:text-foreground";

  return (
    <div className="info-page mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-6 md:px-6 md:py-8 lg:flex-row lg:gap-12 xl:gap-16">
      <nav
        className="flex flex-wrap gap-x-4 gap-y-2 lg:sticky lg:top-24 lg:h-fit lg:w-[7.5rem] lg:shrink-0 lg:flex-col lg:gap-2"
        aria-label="On this page"
      >
        <a href="#connection" className={navLink}>
          Connection
        </a>
        <a href="#security" className={navLink}>
          Security
        </a>
        <a href="#storage" className={navLink}>
          Storage
        </a>
        <a href="#build" className={navLink}>
          Build
        </a>
      </nav>

      <div className="min-w-0 flex-1 space-y-12">
        <header className="relative scroll-mt-6 pb-2">
          <div
            className="pointer-events-none absolute -right-16 -top-12 h-48 w-48 rounded-full bg-primary/[0.06] blur-3xl motion-safe:opacity-100"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute -bottom-8 -left-10 h-40 w-40 rounded-full bg-cyan-500/[0.05] blur-3xl"
            aria-hidden
          />
          <div className="relative border-b border-border/40 pb-8">
            <p className="font-display text-[0.65rem] font-bold uppercase tracking-[0.2em] text-muted-foreground">
              This instance
            </p>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl">
              LM Studio Dash
            </h1>
            <p className="mt-3 max-w-2xl text-pretty text-sm leading-relaxed text-muted-foreground md:text-[0.95rem]">
              Unofficial local companion for LM Studio; the server shells out to{" "}
              <code className="rounded bg-muted/80 px-1 py-0.5 font-mono text-[0.8em] text-foreground">
                lms
              </code>{" "}
              so behavior stays aligned with the CLI where possible.
            </p>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-foreground/70">
              Use the sidebar for Overview, Models, and Logs. Open{" "}
              <button
                type="button"
                className="font-medium text-primary underline-offset-4 hover:underline"
                onClick={() => openSettings()}
              >
                Settings
              </button>{" "}
              for proxy, API keys, and live preview options.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-2">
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

        <PageSection
          id="connection"
          className="scroll-mt-6"
          heading="h2"
          title="Connection & runtime"
          helpContent={help.infoConnection}
          helpLabel="Connection details"
        >
          {snapErr && (
            <p className="text-sm text-destructive" role="alert">
              {snapErr}
            </p>
          )}
          {!snapshot && !snapErr && <ConnectionSkeleton />}
          {snapshot && (
            <div className="space-y-8">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                    This machine (loopback)
                  </p>
                  <p className="mt-1 break-all font-mono text-base font-medium leading-snug text-foreground sm:text-lg">
                    {snapshot.dashboardLocalUrl}
                  </p>
                  <p className="mt-2 max-w-xl text-xs leading-relaxed text-muted-foreground">
                    When the server binds all interfaces, this URL uses{" "}
                    <code className="rounded bg-muted/80 px-1 font-mono text-[0.65rem]">
                      127.0.0.1
                    </code>{" "}
                    for pasting on this host.
                  </p>
                </div>
                <CopyValueButton
                  label="dashboard URL"
                  value={snapshot.dashboardLocalUrl}
                />
              </div>

              <div className="h-px bg-border/50" />

              <div>
                <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                  LAN (IPv4) from this host
                </p>
                {snapshot.dashboardLanUrls.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    No non-loopback IPv4 detected (offline or unusual network
                    layout).
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {snapshot.dashboardLanUrls.map((url) => (
                      <li
                        key={url}
                        className="flex flex-wrap items-start gap-2 border-b border-border/30 pb-2 last:border-0 last:pb-0"
                      >
                        <span className="min-w-0 flex-1 break-all font-mono text-sm font-medium text-foreground">
                          {url}
                        </span>
                        <CopyValueButton label="LAN URL" value={url} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="h-px bg-border/50" />

              <dl className="grid gap-5 sm:grid-cols-[minmax(0,7.5rem)_1fr] sm:gap-x-6 sm:gap-y-5">
                <dt className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                  Listen
                </dt>
                <dd className="min-w-0">
                  <p className="font-mono text-sm font-medium text-foreground">
                    {snapshot.listenHost}:{snapshot.listenPort}
                  </p>
                </dd>

                <dt className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                  LM base URL
                </dt>
                <dd className="flex min-w-0 flex-wrap items-start gap-2">
                  <p className="min-w-0 flex-1 break-all font-mono text-xs leading-snug text-foreground">
                    {snapshot.lmBaseUrl}
                  </p>
                  <CopyValueButton label="LM base URL" value={snapshot.lmBaseUrl} />
                </dd>

                <dt className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                  Metrics retention
                </dt>
                <dd className="text-sm text-foreground">
                  <span className="font-semibold tabular-nums">
                    {snapshot.retentionDays}
                  </span>{" "}
                  day{snapshot.retentionDays === 1 ? "" : "s"} rolling window
                </dd>

                <dt className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                  Proxy
                </dt>
                <dd className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={snapshot.proxyEnabled ? "default" : "secondary"}
                      className="text-[0.65rem]"
                    >
                      {snapshot.proxyEnabled ? "On" : "Off"}
                    </Badge>
                    {snapshot.proxyEnabled && snapshot.proxyPort != null ? (
                      <span className="font-mono text-xs text-muted-foreground">
                        port {snapshot.proxyPort}
                      </span>
                    ) : null}
                  </div>
                  {snapshot.proxyEnabled && snapshot.proxyLocalUrl ? (
                    <p className="break-all font-mono text-xs text-muted-foreground">
                      {snapshot.proxyLocalUrl}
                    </p>
                  ) : null}
                </dd>
              </dl>
            </div>
          )}
        </PageSection>

        <PageSection
          id="security"
          className="scroll-mt-6 border-l-[3px] border-l-primary/55 pl-5 sm:pl-6"
          heading="h2"
          title="Security and scope"
          helpContent={help.infoSecurity}
          helpLabel="Security notes"
          emphasis
        >
          <ul className="mt-1 space-y-3 text-sm leading-relaxed text-muted-foreground">
            <li className="flex gap-2">
              <Shield
                className="mt-0.5 h-4 w-4 shrink-0 text-primary/90"
                aria-hidden
              />
              <span>
                Listen address for this process is under{" "}
                <strong className="font-medium text-foreground/90">
                  Connection &amp; runtime
                </strong>{" "}
                above. Treat exposure like any admin UI: prefer loopback-only
                unless you intentionally serve the LAN.
              </span>
            </li>
            <li>
              When{" "}
              <code className="rounded bg-muted/80 px-1 font-mono text-xs">
                API_KEY
              </code>{" "}
              is set, mutating routes expect{" "}
              <code className="rounded bg-muted/80 px-1 font-mono text-xs">
                X-API-Key
              </code>{" "}
              unless the server injects it for loopback or typical private LAN
              clients (disabled via{" "}
              <code className="rounded bg-muted/80 px-1 font-mono text-xs">
                LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY=false
              </code>
              ). With no{" "}
              <code className="rounded bg-muted/80 px-1 font-mono text-xs">
                API_KEY
              </code>
              , mutations are allowed from any client that can reach the port —
              tighten bind or firewall. Reads can be locked with{" "}
              <code className="rounded bg-muted/80 px-1 font-mono text-xs">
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

        <section
          id="storage"
          className="scroll-mt-6 border-b border-border/40 pb-10"
          aria-labelledby="storage-heading"
        >
          <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2
              id="storage-heading"
              className="font-display text-lg font-semibold tracking-tight text-foreground sm:text-[1.35rem]"
            >
              Storage
            </h2>
            <PanelHelp content={help.infoRetention} label="Retention" />
          </div>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Metrics and completion observations live in a local SQLite database
            next to the server; rolling prune follows the window shown under{" "}
            <strong className="font-medium text-foreground/85">
              Metrics retention
            </strong>{" "}
            above. Tune{" "}
            <code className="rounded bg-muted/80 px-1 font-mono text-xs">
              METRICS_RETENTION_DAYS
            </code>{" "}
            in server config to change it. Live activity buffers are in-memory
            only.
          </p>
        </section>

        <PageSection
          id="build"
          className="scroll-mt-6"
          heading="h2"
          title="Build metadata"
          helpContent={help.infoMeta}
          helpLabel="Version metadata"
          emphasis
        >
          {metaErr && (
            <p className="text-sm text-destructive" role="alert">
              {metaErr}
            </p>
          )}
          {!meta && !metaErr && <MetaSkeleton />}
          {meta && (
            <div className="mt-2 overflow-hidden rounded-lg border border-border/45 bg-muted/[0.04]">
              <Table>
                <TableHeader>
                  <TableRow className="border-border/40 hover:bg-transparent">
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
                    <TableRow
                      key={row.label}
                      className="border-border/35 hover:bg-muted/25"
                    >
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
            </div>
          )}
        </PageSection>
      </div>
    </div>
  );
}
