"use client";

import { useEffect, useState } from "react";

const two = (n: number) => String(n).padStart(2, "0");

/** « 12 min 27 s », « 1 h 04 min », « 42 s ». */
export function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h >= 24) return `${Math.floor(h / 24)} j ${h % 24} h`;
  if (h) return `${h} h ${two(m)} min`;
  if (m) return `${m} min ${two(s % 60)} s`;
  return `${s} s`;
}

/** Hook : l'heure qui avance chaque seconde (pour les comptes à rebours). */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

