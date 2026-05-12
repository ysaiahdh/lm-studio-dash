import { parseLogLine, LOG_LEVEL_CLASS, type LogLevelKey } from "@/lib/parseLogLine";
import { cn } from "@/lib/utils";

const CHANNEL_CLASS = {
  stdout: "text-zinc-500",
  stderr: "text-orange-500 dark:text-orange-400",
} as const;

function stripStreamPrefix(line: string): { channel: "stdout" | "stderr" | null; body: string } {
  const m = /^\[(stdout|stderr)] (.+)$/s.exec(line);
  if (!m) return { channel: null, body: line };
  return { channel: m[1] as "stdout" | "stderr", body: m[2] };
}

export function LogLineBlock({
  line,
  showChannel,
  className,
}: {
  line: string;
  /** LM stream lines prefixed with [stdout]/[stderr] */
  showChannel?: boolean;
  className?: string;
}) {
  const { channel, body } = showChannel
    ? stripStreamPrefix(line)
    : ({ channel: null, body: line } as { channel: "stdout" | "stderr" | null; body: string });
  const parsed = parseLogLine(body);

  if (parsed.kind === "text") {
    return (
      <div className={cn("whitespace-pre-wrap break-all", className)}>
        {channel ? (
          <span className={cn("mr-2 font-semibold", CHANNEL_CLASS[channel])}>[{channel}]</span>
        ) : null}
        <span className="text-foreground/90">{parsed.text}</span>
      </div>
    );
  }

  const levelClass = LOG_LEVEL_CLASS[parsed.levelKey as LogLevelKey] ?? LOG_LEVEL_CLASS.unknown;

  return (
    <div className={cn("break-words", className)}>
      {channel ? (
        <span className={cn("mr-2 align-top font-mono text-[0.65rem] font-semibold", CHANNEL_CLASS[channel])}>
          [{channel}]
        </span>
      ) : null}
      {parsed.time ? <span className="mr-2 text-muted-foreground">{parsed.time}</span> : null}
      <span className={cn("mr-2 font-mono text-[0.7rem] font-bold uppercase", levelClass)}>{parsed.levelLabel}</span>
      <span className="text-foreground/90">{parsed.message}</span>
      {parsed.detail ? (
        <span className="mt-0.5 block pl-0 text-[0.7rem] text-muted-foreground opacity-90">{parsed.detail}</span>
      ) : null}
    </div>
  );
}
