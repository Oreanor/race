// pm2 on the server (npm run deploy starts or reloads it): Next.js on 127.0.0.1, and the front
// door (server/multiplayer.ts: the game passed through, multiplayer at <base path>/mp) that a
// reverse proxy sends <base path> to. Ports and the path come from the deploy (scripts/deploy.mjs).
const base = process.env.CITYRIDER_BASE_PATH ?? '/cityrider';
const nextPort = process.env.CITYRIDER_NEXT_PORT ?? '3100';
const doorPort = process.env.CITYRIDER_PORT ?? '3102';
const root = require('path').join(__dirname, '..');

module.exports = {
  apps: [
    {
      name: 'cityrider-next',
      cwd: root,
      script: 'node_modules/next/dist/bin/next',
      args: `start -p ${nextPort} -H 127.0.0.1`,
      env: { NODE_ENV: 'production', NEXT_PUBLIC_BASE_PATH: base },
    },
    {
      name: 'cityrider-mp',
      cwd: root,
      script: 'server/multiplayer.ts',
      interpreter_args: '--experimental-strip-types',
      env: { NODE_ENV: 'production', NEXT_PUBLIC_BASE_PATH: base, MP_PORT: doorPort, MP_NEXT_HOST: '127.0.0.1', MP_NEXT_PORT: nextPort },
    },
  ],
};
