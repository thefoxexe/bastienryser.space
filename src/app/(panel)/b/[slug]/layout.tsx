import { BusinessFrame } from "@/components/shell/business-frame";
import { appConnector } from "@/lib/app-stats";
import { getBusiness } from "@/lib/data";
import { businessApps } from "@/modules/apps";

export default async function BusinessLayout({ children, params }: LayoutProps<"/b/[slug]">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const apps = businessApps(business, { hasApp: !!(await appConnector(business.id)) });

  return (
    <BusinessFrame
      base={`/b/${business.slug}`}
      business={{ name: business.name, logo_url: business.logo_url, description: business.description, websites: business.websites, archived: !!business.archived_at }}
      apps={apps}
    >
      {children}
    </BusinessFrame>
  );
}
