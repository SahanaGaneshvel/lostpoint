// PM2 process file. On the VM: pm2 start infra/ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: 'lostpoint',
      cwd: '/opt/lostpoint/server',
      script: 'src/index.js',
      node_args: '--max-old-space-size=512',
      instances: 1, // Socket.IO state is in memory: one process only
      exec_mode: 'fork',
      max_memory_restart: '650M',
      kill_timeout: 8000,
      env: {
        NODE_ENV: 'production',
        PORT: 8080
      },
      out_file: '/home/lostpoint/.pm2/logs/lostpoint-out.log',
      error_file: '/home/lostpoint/.pm2/logs/lostpoint-err.log',
      time: true
    }
  ]
};
