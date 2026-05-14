import { useState } from "react";
import { useRuntime, useRuntimeStatus } from "../context/RuntimeContext";
import { truncateMiddle } from "../lib/truncateMiddle";
import { PanelHelp } from "./PanelHelp";
import { help } from "../lib/helpCopy";
import { LmsLocalServerControls } from "./LmsLocalServerControls";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";

/** Modal with bind / LM / proxy / sampler / API lock + LMS dump (shared runtime context). */
export function ConnectionDetailsDialog() {
  const [open, setOpen] = useState(false);
  const rt = useRuntimeStatus();
  const { refresh: refreshRuntime } = useRuntime();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs font-semibold">
          Connection details
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] max-w-md gap-0 overflow-hidden p-0 sm:max-w-md">
        <DialogHeader className="border-b px-6 pb-4 pt-6">
          <div className="flex items-start justify-between gap-3">
            <DialogTitle className="font-display text-xl tracking-tight">Connection</DialogTitle>
            <PanelHelp content={help.overviewRuntime} label="About connection status" />
          </div>
        </DialogHeader>
        <ScrollArea className="max-h-[55vh] px-6 py-4">
          <dl className="grid gap-3 text-sm">
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="font-semibold text-muted-foreground">Bind</dt>
              <dd className="break-all font-mono text-xs">{rt.bindLabel}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="font-semibold text-muted-foreground">LM base URL</dt>
              <dd className="break-all font-mono text-xs">{truncateMiddle(rt.lmUrl, 56)}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="font-semibold text-muted-foreground">LM REST</dt>
              <dd>
                {rt.lmApiOk === true ? (
                  <Badge className="border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                    reachable
                  </Badge>
                ) : rt.lmApiOk === false ? (
                  <Badge variant="destructive">unreachable</Badge>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="font-semibold text-muted-foreground">Proxy</dt>
              <dd>{rt.proxySummary}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="font-semibold text-muted-foreground">Sampler</dt>
              <dd>{rt.samplerLabel}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="font-semibold text-muted-foreground">API access</dt>
              <dd>{rt.apiLockLabel}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="font-semibold text-muted-foreground">Last sample</dt>
              <dd>{rt.sampleAgeLabel}</dd>
            </div>
          </dl>
          <div className="mt-4 space-y-3 rounded-lg border bg-muted/30 p-3">
            <p className="text-xs font-semibold text-foreground/90">LM local API</p>
            <LmsLocalServerControls
              compact
              active={open}
              hideHttpBadge
              onLmsChanged={() => void refreshRuntime()}
            />
          </div>
        </ScrollArea>
        <DialogFooter className="border-t px-6 py-4">
          <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
