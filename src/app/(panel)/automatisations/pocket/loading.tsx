/**
 * Pendant qu'une app du business charge ses données : l'en-tête et les onglets restent affichés,
 * seule la zone de contenu attend. Comme ce squelette est préchargé avec les liens, un clic répond tout de suite.
 */
export default function Loading() {
  return (
    <div role="status" aria-label="Chargement" className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">
      <div className="h-[132px] animate-pulse rounded-[22px] bg-fill" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="h-[220px] animate-pulse rounded-[22px] bg-fill [animation-delay:120ms]" />
        <div className="h-[220px] animate-pulse rounded-[22px] bg-fill [animation-delay:240ms]" />
      </div>
    </div>
  );
}
