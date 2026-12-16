import type { Metadata } from "next";
import { Card, CardHeader } from "@/components/ui";
import { listCourses } from "@/lib/pocket";
import { cyberlearnState, listCyberlearnCourses, listDocuments } from "@/lib/school";
import { CopyLink, CyberlearnForm, MapSelect, SyncCyberlearnButton } from "../client";

export const metadata: Metadata = { title: "Cyberlearn · École" };

// La page de connexion de l'app mobile Moodle : après le login HES-SO, elle renvoie vers « moodlemobile://token=… ».
const LAUNCH = "https://cyberlearn.hes-so.ch/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=bastienspace&urlscheme=moodlemobile";

const when = (iso: string) => new Date(iso).toLocaleString("fr-CH", { timeZone: "Europe/Zurich", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default async function CyberlearnPage() {
  const cyber = await cyberlearnState();
  if (!cyber) return null;
  const [remote, courses, docs] = await Promise.all([listCyberlearnCourses(), listCourses(), listDocuments()]);
  const linked = remote.filter((r) => r.course_id && !r.ignored);
  const others = remote.filter((r) => !r.course_id || r.ignored);
  const count = (id: number) => docs.filter((d) => d.cyberlearn_course_id === id).length;
  const options = courses.map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="Connexion"
          description={
            cyber.connected
              ? `Connecté. Au milieu de chaque cours de ton horaire, l'app regarde les fichiers de cette branche sur Cyberlearn, puis encore quand l'enregistrement de la séance arrive : ce que le prof dépose le matin même sert déjà pour la fiche. « Synchroniser maintenant » refait la liste complète de tes cours.${cyber.syncedAt ? ` Dernière liste complète : ${when(cyber.syncedAt)}.` : ""}`
              : "Cyberlearn n'a pas de clé API à copier : on passe par la connexion de l'app mobile Moodle, qui donne un jeton personnel. Il est rangé dans le coffre (Vault) et ne sert qu'à lire tes cours."
          }
          action={cyber.connected ? <SyncCyberlearnButton /> : null}
        />
        <div className="flex flex-col gap-4 p-5 pt-4 sm:p-6 sm:pt-4">
          {cyber.error ? <p className="rounded-[12px] bg-fill px-3 py-2 text-[13px] text-danger">{cyber.error}</p> : null}
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-[14px] leading-relaxed text-muted marker:text-faint">
            <li>
              Sur un ordinateur, dans Chrome : ouvre les outils de développement (<span className="font-medium text-text">F12</span>, ou Cmd + Option + I sur Mac), onglet{" "}
              <span className="font-medium text-text">Console</span>.
            </li>
            <li>
              Dans le même onglet, ouvre ce lien et connecte-toi avec ton compte HES-SO si on te le demande :
              <div className="mt-2">
                <CopyLink value={LAUNCH} />
              </div>
            </li>
            <li>
              La page reste blanche, et la console affiche une ligne rouge du genre{" "}
              <span className="font-mono text-[12px] text-text">Failed to launch &apos;moodlemobile://token=…&apos;</span>. Copie ce lien (de{" "}
              <span className="font-mono text-[12px] text-text">moodlemobile://</span> jusqu&apos;à la fin) et colle-le ici.
            </li>
            <li>
              Rien dans la console ? Onglet <span className="font-medium text-text">Network</span>, coche « Preserve log », rouvre le lien : la dernière ligne{" "}
              <span className="font-mono text-[12px] text-text">launch.php</span> a un en-tête <span className="font-mono text-[12px] text-text">Location</span> qui contient le même lien.
            </li>
          </ol>
          <CyberlearnForm connected={cyber.connected} />
          <p className="text-[12px] text-faint">
            Ce jeton donne le même accès que l&apos;app Moodle sur ton téléphone. Ne le colle nulle part ailleurs. Il peut expirer : si la synchro échoue, tu reçois une notification et tu refais ces étapes.
          </p>
        </div>
      </Card>

      {remote.length ? (
        <Card>
          <CardHeader
            title="Tes cours Cyberlearn"
            description="Relie chaque cours à sa branche : ses fichiers vont dans cette branche. Les cours au même nom que ton horaire sont reliés tout seuls. Seuls les cours reliés sont téléchargés."
          />
          <div className="p-5 pt-2 sm:p-6 sm:pt-2">
            <ul className="flex flex-col divide-y divide-border">
              {[...linked, ...others].map((r) => (
                <li key={r.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0">
                    <span className={r.ignored ? "block truncate text-[14px] text-faint" : "block truncate text-[14px]"}>{r.name}</span>
                    <span className="block text-[12px] text-faint">
                      {r.short_name}
                      {r.course_id && !r.ignored ? ` · ${count(r.id)} fichier${count(r.id) > 1 ? "s" : ""}` : ""}
                    </span>
                  </span>
                  <MapSelect id={r.id} value={r.ignored ? "ignore" : (r.course_id ?? "")} courses={options} />
                </li>
              ))}
            </ul>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
