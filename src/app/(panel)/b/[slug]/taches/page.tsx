import type { Metadata } from "next";
import { TodoList } from "@/components/todo-list";
import { Card, CardHeader } from "@/components/ui";
import { getBusiness } from "@/lib/data";
import { lastDays } from "@/lib/metrics";
import { listDoneTasks, listOpenTasks } from "@/lib/projects";
import { DoneTasks, NewTask } from "./client";

export const metadata: Metadata = { title: "Tâches" };

/** Tâches d'un business sans vrais projets (Cantia) : une seule liste, cochable, triée par échéance. */
export default async function TasksPage({ params }: PageProps<"/b/[slug]/taches">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const [open, done] = await Promise.all([listOpenTasks({ businessId: business.id }), listDoneTasks(business.id)]);
  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">
      <Card>
        <NewTask businessId={business.id} slug={business.slug} />
        <div className="border-t border-border">
          <TodoList tasks={open} today={lastDays(1)[0]} showBusiness={false} empty="Rien à faire. Ajoute une tâche ci-dessus." />
        </div>
      </Card>
      {done.length ? (
        <Card>
          <CardHeader title="Faites récemment" />
          <div className="pt-2">
            <DoneTasks tasks={done} slug={business.slug} />
          </div>
        </Card>
      ) : null}
    </div>
  );
}
