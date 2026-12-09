// Bundles the API into dist/. npm packages stay external (installed in the image);
// our own workspace packages (@pnpb/*) and relative files are bundled in.
import { build } from 'esbuild'

await build({
  entryPoints: ['src/server.ts', 'src/worker.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  logLevel: 'info',
  plugins: [
    {
      name: 'externalize-npm',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) =>
          args.path.startsWith('@pnpb/') ? undefined : { path: args.path, external: true },
        )
      },
    },
  ],
})
