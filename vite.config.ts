import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

// Punto 38 del Word: las tipografias se sirven desde la propia app.
// Los .woff2 viven en assets/fuentes/fuentes.json en base64 porque el repo se edita
// desde el editor web de GitHub, que no acepta archivos binarios. Este paso los
// decodifica a public/fonts en cada build. Cuando se puedan subir binarios (o haya
// un token), basta con dejar los .woff2 en public/fonts y borrar este bloque y el json.
const FUENTES_DIR = path.resolve(process.cwd(), 'public/fonts');
const FUENTES_JSON = path.resolve(process.cwd(), 'assets/fuentes/fuentes.json');
try {
  if (fs.existsSync(FUENTES_JSON)) {
    const mapa = JSON.parse(fs.readFileSync(FUENTES_JSON, 'utf8')) as Record<string, string>;
    fs.mkdirSync(FUENTES_DIR, { recursive: true });
    for (const [nombre, b64] of Object.entries(mapa)) {
      fs.writeFileSync(path.join(FUENTES_DIR, nombre), Buffer.from(b64, 'base64'));
    }
    console.log('[fuentes] ' + Object.keys(mapa).length + ' tipografias listas en public/fonts');
  }
} catch (err) {
  console.warn('[fuentes] no se pudieron preparar las tipografias:', err);
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      // Punto 39 del Word: paleta de la app (blanco, beige claro, #3e2b56 y #f29499).
      // Se reescriben los VALORES de color del CSS generado. Los selectores de Tailwind
      // llevan el # escapado (\#412a56), asi que no se tocan y las clases siguen coincidiendo
      // con el className que queda en el JavaScript.
      {
        name: 'veso-palette',
        apply: 'build',
        generateBundle(_options: unknown, bundle: Record<string, { type: string; fileName: string; source?: unknown }>) {
          const map: Array<[RegExp, string]> = [
            [/(?<!\\)#412a56/gi, '#3e2b56'],
            [/(?<!\\)#ffb5c0/gi, '#f29499'],
            [/(?<!\\)#e290a5/gi, '#f29499'],
            [/(?<!\\)#f6f3f8/gi, '#f4efe6'],
            [/(?<!\\)#fff0f3/gi, '#fdf1f1'],
            [/(?<!\\)#e5dce9/gi, '#e6dccb'],
          ];
          for (const file of Object.values(bundle)) {
            if (file.type === 'asset' && file.fileName.endsWith('.css') && typeof file.source === 'string') {
              let css = file.source as string;
              for (const [pattern, value] of map) css = css.replace(pattern, value);
              file.source = css;
            }
          }
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'qrcode',
        'jsqr',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
