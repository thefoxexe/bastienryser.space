import { ArrowUpRight } from "lucide-react";
import { BusinessMark } from "@/components/business-mark";
import { SectionFrame } from "@/components/shell/section-frame";
import { appConnector } from "@/lib/app-stats";
import { getBusiness } from "@/lib/data";
import { businessApps } from "@/modules/apps";

/** Un business : son nom et ses sites, puis ses onglets (Aperçu en chiffres, puis le détail). */
export default async function BusinessLayout({ children, params }: LayoutProps<"/b/[slug]">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const base = `/b/${business.slug}`;
  const apps = businessApps(business, { hasApp: !!(await appConnector(business.id)) });
  const sections = [
    { label: "Aperçu", href: base, tabs: [{ href: base, label: "Aperçu" }] },
    ...apps.map((a) => ({ label: a.label, href: base + a.href, tabs: a.tabs.map((t) => ({ href: base + t.href, label: t.label })) })),
  ];

  return (
    <SectionFrame
      sections={sections}
      header={
        <div className="animate-rise flex items-center gap-4">
          <BusinessMark name={business.name} color={business.color} logoUrl={business.logo_url} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[32px] font-semibold leading-tight tracking-[-0.03em]">{business.name}</h1>
              {business.archived_at ? <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] text-muted">Archivé</span> : null}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
              {business.description ? <span className="hidden sm:inline">{business.description}</span> : null}
              {business.websites.map((w, i) => (
                <a
                  key={w}
                  href={w}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={`group items-center gap-0.5 transition hover:text-text ${i === 0 ? "inline-flex" : "hidden sm:inline-flex"}`}
                >
                  {w.replace(/^https?:\/\//, "")}
                  <ArrowUpRight className="size-3 opacity-60 transition group-hover:opacity-100" />
                </a>
              ))}
            </div>
          </div>
        </div>
      }
    >
      {children}
    </SectionFrame>
  );
}
