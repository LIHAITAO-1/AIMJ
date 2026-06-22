"use client";

import { useEffect, useState } from "react";
import { getAuthStatus, getCurrentUser, logout, type AuthStatus } from "@/lib/auth";
import type { User } from "@/lib/types";
import LoginForm from "@/components/LoginForm";
import RegisterForm from "@/components/RegisterForm";
import HomeDashboard from "@/components/HomeDashboard";

const DEFAULT_AUTH_STATUS: AuthStatus = {
  remoteConfigured: true,
};

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>(DEFAULT_AUTH_STATUS);
  const [showRegister, setShowRegister] = useState(false);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    const [nextUser, nextStatus] = await Promise.all([getCurrentUser(), getAuthStatus()]);
    setUser(nextUser);
    setAuthStatus(nextStatus);
  }

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <span className="text-stage-muted">加载中...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
        <h1 className="text-3xl font-bold text-stage-accent">叮叮短剧</h1>
        <p className="text-stage-muted">快速制作漫剧：剧本 · 人物 · 场景 · 音色 · 视频</p>
        {!authStatus.remoteConfigured && (
          <div className="w-full max-w-xl rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-200">
            {authStatus.message}
          </div>
        )}
        {showRegister ? (
          <RegisterForm
            disabledReason={!authStatus.remoteConfigured ? authStatus.message : undefined}
            onSuccess={() => {
              setShowRegister(false);
              refresh();
            }}
          />
        ) : (
          <LoginForm
            disabledReason={!authStatus.remoteConfigured ? authStatus.message : undefined}
            onSuccess={refresh}
          />
        )}
        <button
          type="button"
          className="text-sm text-stage-muted hover:text-stage-accent"
          onClick={() => setShowRegister(!showRegister)}
        >
          {showRegister ? "已有账号？去登录" : "没有账号？去注册"}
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
