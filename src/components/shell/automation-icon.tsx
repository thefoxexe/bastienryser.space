import { Building2, GraduationCap, Mic, Send } from "lucide-react";
import type { AutomationIcon as Kind } from "@/lib/automations";

export function AutomationIcon({ icon, className }: { icon: Kind; className?: string }) {
  const Icon = icon === "office" ? Building2 : icon === "prospection" ? Send : icon === "ecole" ? GraduationCap : Mic;
  return <Icon className={className} />;
}
