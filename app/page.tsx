"use client";

import { useEffect, useState } from "react";
import { getCurrentUser, logout } from "@/lib/auth";
import type { User } from "@/lib/types";
import LoginForm from "@/components/LoginForm";
import RegisterForm from "@/components/RegisterForm";
import HomeDashboard from "@/components/HomeDashboard";

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [showRegister, setShowRegister] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getCurrentUser().then((u) => {
      setUser(u);
      setLoading(false);
    });
  }, []);

  function refresh() {
    getCurrentUser().then(setUser);
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <span className="text-stage-muted">加载中…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
        <h1 className="text-3xl font-bold text-stage-accent">叮叮短剧</h1>
        <p className="text-stage-muted">快速制作漫剧：剧本 · 人物 · 场景 · 音色 · 视频</p>
        {showRegister ? (
          <RegisterForm
            onSuccess={() => {
              setShowRegister(false);
              refresh();
            }}
          />
        ) : (
          <LoginForm onSuccess={refresh} />
        )}
        <button
          type="button"
          className="text-sm text-stage-muted hover:text-stage-accent"
          onClick={() => setShowRegister(!showRegister)}
        >
          {showRegister ? "已有账户？去登录" : "没有账户？去注册"}
        </button>
      </div>
    );
  }

  return (
    <HomeDashboard
      user={user}
      onLogout={() => {
        logout();
        refresh();
      }}
    />
  );
}
