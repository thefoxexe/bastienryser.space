import { SectionFrame, type FrameSection } from "@/components/shell/section-frame";
import type { AutomationIcon as Kind } from "@/lib/automations";
import { AutomationIcon } from "./automation-icon";

/** Une automatisation (Office, Prospection, Pocket) : son en-tête et ses onglets, comme un business. */
export function AutomationFrame({ icon, title, description, tabs, children }: { icon: Kind; title: string; description: string; tabs: FrameSection[]; children: React.ReactNode }) {
  return (
    <SectionFrame
      sections={tabs}
      header={
        <div className="animate-rise flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-ink text-ink-text">
            <AutomationIcon icon={icon} className="size-[22px] stroke-[1.75]" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-[32px] font-semibold leading-tight tracking-[-0.03em]">{title}</h1>
            <p className="text-[13px] text-muted">{description}</p>
          </div>
        </div>
      }
    >
      {children}
    </SectionFrame>
  );
}
