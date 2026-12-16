"use client";

import { useEffect } from "react";

/** Télécharge le moteur 3D du bureau pendant que tu regardes la grille : à l'ouverture du Bureau, il est déjà là. */
export function PreloadOfficeEngine() {
  useEffect(() => {
    const load = () => void import("./engine").catch(() => {});
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(load, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(load, 1200);
    return () => clearTimeout(t);
  }, []);
  return null;
}
