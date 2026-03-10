"use client";

import { useEffect } from "react";
import { db, defaultComicStyles } from "@/lib/db";

export default function SeedDefaults() {
  useEffect(() => {
    db.comicStyles.count().then((n) => {
      if (n === 0) {
        defaultComicStyles.forEach((s) => {
          db.comicStyles.add({ ...s, id: crypto.randomUUID() });
        });
      }
    });
  }, []);
  return null;
}
