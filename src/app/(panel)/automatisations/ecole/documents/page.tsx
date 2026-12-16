import type { Metadata } from "next";
import { listCourses } from "@/lib/pocket";
import { cyberlearnState, listDocuments } from "@/lib/school";
import { Finder } from "../finder";

export const metadata: Metadata = { title: "Documents · École" };

export default async function DocumentsPage() {
  const cyber = await cyberlearnState();
  if (!cyber) return null;
  const [courses, docs] = await Promise.all([listCourses(), listDocuments()]);
  return <Finder folders={courses.map((c) => ({ id: c.id, name: c.name }))} docs={docs} />;
}
