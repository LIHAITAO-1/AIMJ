"use client";

import { useEffect } from "react";
import { db, defaultComicStyles } from "@/lib/db";
import { createId } from "@/lib/id";

export default function SeedDefaults() {
  useEffect(() => {
    db.comicStyles.count().then((n) => {
      if (n === 0) {
        defaultComicStyles.forEach((s) => {
          db.comicStyles.add({ ...s, id: createId() });
        });
      }
    });
  }, []);
  return null;
}
