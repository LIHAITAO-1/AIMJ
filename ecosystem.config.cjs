module.exports = {
  apps: [
    {
      name: "aimj",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3000 -H 127.0.0.1",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      env: {
        NODE_ENV: "production",
        PORT: "3000",
      },
    },
    {
      name: "aimj-auto-analysis-worker",
      cwd: __dirname,
      script: "scripts/auto-analysis-worker.mjs",
      instances: 3,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: "production",
        AUTO_ANALYSIS_WORKER_URL: "http://127.0.0.1:3000",
      },
    },
    {
      name: "aimj-auto-video-worker",
      cwd: __dirname,
      script: "scripts/auto-video-worker.mjs",
      instances: 1,
      exec_mode: "fork",
      stop_exit_codes: [0],
      env: { NODE_ENV: "production" },
    },
  ],
};
