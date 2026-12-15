import { redirect } from "next/navigation";

/** Ancienne adresse : les réglages d'un business sont maintenant dans le business lui-même. */
export default async function EditBusinessPage({ params }: PageProps<"/reglages/business/[slug]">) {
  const { slug } = await params;
  redirect(`/b/${slug}/reglages`);
}
