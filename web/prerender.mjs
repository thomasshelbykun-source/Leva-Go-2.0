import { readFile, writeFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server.js';
import { createServer } from 'vite';

// Usa o mesmo componente da aplicação para que os links funcionem durante o download do JavaScript.
const server = await createServer({ optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
try {
  const { Welcome } = await server.ssrLoadModule('/src/cliente/Welcome.tsx');
  const path = '/cliente/boas-vindas';
  const markup = renderToStaticMarkup(createElement(StaticRouter, { location: path }, createElement(Welcome)));
  const file = new URL('./dist/index.html', import.meta.url);
  const html = await readFile(file, 'utf8');
  const placeholder = '<div id="root"></div>';
  if (!html.includes(placeholder)) throw new Error('Falta o elemento root no HTML.');
  const shell = `<template id="welcome-shell">${markup}</template>
    ${placeholder}
    <script>
      (() => {
        const path = location.pathname.replace(/\\/$/, '');
        if (path !== '${path}' && path !== '') return;
        if (!path) {
          try {
            if (['cliente','estafeta','admin'].some(app => {
              const key = 'levago.' + app + '.token';
              return localStorage.getItem(key) || sessionStorage.getItem(key);
            })) return;
          } catch {}
        }
        document.getElementById('root').append(document.getElementById('welcome-shell').content);
      })();
    </script>`;
  // Uma ligação móvel pode demorar mais numa ida extra ao servidor do que a
  // transferir os estilos base comprimidos. Os estilos de mapas e do admin continuam separados.
  const stylesheet = html.match(/<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+\.css)">/);
  if (!stylesheet) throw new Error('Falta a folha de estilos principal.');
  const css = await readFile(new URL('.' + stylesheet[1], file), 'utf8');
  const page = html.replace(stylesheet[0], () => `<style>${css}</style>`);
  await writeFile(file, page.replace(placeholder, () => shell));
} finally {
  await server.close();
}
