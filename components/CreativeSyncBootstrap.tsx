"use client";

import { useEffect } from "react";
import { getCurrentUser } from "@/lib/auth";
import { startCreativeSync, stopCreativeSync } from "@/lib/creative-sync";
import { ensureRandomUuidPolyfill } from "@/lib/id";

export default function CreativeSyncBootstrap() {
  useEffect(() => {
    ensureRandomUuidPolyfill();

    let mounted = true;
    getCurrentUser()
      .then((user) => {
        if (!mounted || !user) return;
        startCreativeSync(user.id);
      })
      .catch(() => undefined);

    return () => {
      mounted = false;
      stopCreativeSync();
    };
  }, []);

  return null;
}
