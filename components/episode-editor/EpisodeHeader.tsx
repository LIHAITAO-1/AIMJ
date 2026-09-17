"use client";

import Link from "next/link";
import { APP_NAME } from "@/lib/brand";

type StepMeta = { title: string };

type EpisodeHeaderProps = {
  projectTitle: string;
  episodeTitle: string;
  steps: readonly string[];
  stepKeys: readonly string[];
  stepMeta: Record<string, StepMeta>;
  step: string;
  currentStepIndex: number;
  currentStepMeta: StepMeta & { description: string };
  counts: { shots: number; characters: number; scenes: number; works: number };
  onStepChange: (step: string) => void;
  onBackProject: () => void;
};

export function EpisodeHeader({
  projectTitle,
  episodeTitle,
  steps,
  stepKeys,
  stepMeta,
  step,
  currentStepIndex,
  currentStepMeta,
  counts,
  onStepChange,
  onBackProject,
}: EpisodeHeaderProps) {
  return (
    <header className="glass-card hero-sheen overflow-hidden px-4 py-4">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Link href="/" className="glass-pill text-sm text-stage-soft hover:text-white">
            返回工作台
          </Link>
          <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={onBackProject}>
            返回项目
          </button>
          <span className="glass-pill text-xs">{APP_NAME}</span>
        </div>

        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_660px]">
          <div className="min-w-0">
            <div className="text-2xl font-semibold text-white md:text-3xl">{episodeTitle}</div>
            <div className="mt-1 text-sm text-stage-soft">{projectTitle}</div>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-stage-soft">{currentStepMeta.description}</p>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <span className="glass-pill">{counts.shots} 个镜头</span>
              <span className="glass-pill">{counts.characters} 个角色</span>
              <span className="glass-pill">{counts.scenes} 个场景</span>
              <span className="glass-pill">{counts.works} 个作品</span>
            </div>
          </div>

          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {steps.map((label, index) => {
                const key = stepKeys[index];
                const active = key === step;
                const completed = index < currentStepIndex;
                return (
                  <button key={key} type="button" data-selected={active} onClick={() => onStepChange(key)} className="glass-option min-h-[84px] px-3 py-2.5 text-left">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-white">{label}</span>
                      <span className="glass-pill px-2 py-1 text-[10px]">{completed ? "已完成" : index + 1}</span>
                    </div>
                    <div className="mt-1 text-[11px] leading-4 text-stage-soft">{stepMeta[key].title}</div>
                  </button>
                );
              })}
            </div>

            <div className="glass-panel p-4">
              <p className="section-kicker">Episode workspace</p>
              <div className="mt-2 flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-white">{currentStepMeta.title}</h2>
                <span className="glass-pill text-[11px]">步骤 {currentStepIndex + 1}</span>
              </div>
              <p className="mt-2 text-sm leading-6 text-stage-soft">
                当前进度在第 {currentStepIndex + 1} 步。你可以按顺序推进，也可以随时回到前面的阶段继续调整。
              </p>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
