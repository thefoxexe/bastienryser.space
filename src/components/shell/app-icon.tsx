import { Building2, Crosshair, FileText, FolderKanban, LineChart, ListChecks, Megaphone, Radar, Settings, UserPlus, Users, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { AppIcon } from "@/modules/apps";

export const APP_ICONS: Record<AppIcon, LucideIcon> = {
  prospection: Crosshair,
  equipe: Users,
  bureau: Building2,
  inscriptions: UserPlus,
  argent: Wallet,
  devis: FileText,
  trafic: LineChart,
  reseaux: Megaphone,
  taches: ListChecks,
  projets: FolderKanban,
  veille: Radar,
  reglages: Settings,
};
