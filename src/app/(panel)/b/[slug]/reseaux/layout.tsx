export default function SocialLayout({ children }: LayoutProps<"/b/[slug]/reseaux">) {
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pt-6 sm:px-10 sm:pt-8">
      <div className="-mx-4 sm:-mx-10">{children}</div>
    </div>
  );
}
