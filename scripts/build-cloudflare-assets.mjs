process.env.AUDIOCODE_CLOUDFLARE_STATIC_ASSETS = 'true';
const { build } = await import('vite');
await build({ mode: 'production' });
