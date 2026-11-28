import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// O beacon do Cloudflare Web Analytics e' a UNICA coisa externa permitida no
// site: este teste trava a CSP e as paginas para que nada mais entre sem aviso.
const ler = (caminho: string) => readFileSync(new URL(caminho, import.meta.url), "utf8");

const TOKEN = "d4cf1559ce294cb99bd2deec4d535e0b";
const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";
const PAGINAS = { "index.html": ler("../index.html"), "public/sobre/index.html": ler("../public/sobre/index.html") };

const toml = ler("../netlify.toml");
const csp = /Content-Security-Policy = "([^"]+)"/.exec(toml)?.[1] ?? "";
const diretiva = (nome: string) => (new RegExp(`(?:^|; )${nome} ([^;]+)`).exec(csp)?.[1] ?? "").split(/\s+/);

test("CSP: o beacon e' liberado no script-src e no connect-src, e so' ele", () => {
  assert.ok(csp.length > 0, "CSP encontrada no netlify.toml");
  assert.deepEqual(diretiva("script-src"), ["'self'", "'wasm-unsafe-eval'", "https://static.cloudflareinsights.com"]);
  assert.deepEqual(diretiva("connect-src"), ["'self'", "https://cloudflareinsights.com"]);
  assert.deepEqual(diretiva("default-src"), ["'self'"]);
  assert.ok(!/unsafe-inline|unsafe-eval'(?!\s|;)|\*/.test(csp.replace("'wasm-unsafe-eval'", "")), "sem inline, eval nem curinga");
  assert.ok(!/https?:/.test(diretiva("style-src").join(" ")), "style-src continua so' do proprio site");
});

for (const [nome, html] of Object.entries(PAGINAS)) {
  test(`${nome}: tem o beacon com o token e nenhum outro script externo`, () => {
    const tags = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    const externos = tags.filter((t) => /\bsrc\s*=\s*["']https?:\/\//.test(t));
    assert.equal(externos.length, 1, `um unico script externo: ${externos.join(" | ")}`);
    assert.ok(externos[0].includes(`src="${BEACON_SRC}"`), "e' o beacon do Cloudflare");
    assert.match(externos[0], /\bdefer\b/);
    assert.ok(externos[0].includes(`data-cf-beacon='{"token": "${TOKEN}"}'`), "com o token do site");
    // CSP proibe script inline: nenhum <script> sem src, a nao ser dados JSON-LD.
    for (const t of tags) {
      if (/\bsrc\s*=/.test(t)) continue;
      assert.match(t, /type="application\/ld\+json"/, `script sem src deve ser JSON-LD: ${t}`);
    }
    assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<script[\s\S]*?<\/script>/g, "")), "sem manipulador inline (onclick...)");
  });
}

test("outras origens externas nao entram em links de recurso das paginas", () => {
  for (const [nome, html] of Object.entries(PAGINAS)) {
    const recursos = [...html.matchAll(/<(?:link|img|iframe|source)\b[^>]*\b(?:href|src)\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>/g)]
      .filter((m) => !/rel="(canonical|alternate)"/.test(m[0]) && !/^<link[^>]*rel="(canonical|me|author)"/.test(m[0]));
    const carrega = recursos.filter((m) => /<(img|iframe|source)\b|rel="(stylesheet|preload|icon|manifest|modulepreload)"/.test(m[0]));
    assert.deepEqual(carrega.map((m) => m[1]), [], `${nome}: nenhum recurso carregado de outro site`);
  }
});

test("nenhuma pagina nem o README afirma 'sem analytics' ou 'sem requisicao externa' (inclusive no JSON-LD)", () => {
  const textos = { ...PAGINAS, "README.md": ler("../README.md"), "public/llms.txt": ler("../public/llms.txt") };
  const proibido = /nem analytics|sem analytics|nem requisi[cç][aã]o (a sites )?externa|nem requisi[cç][aã]o a sites externos|nenhuma requisi[cç][aã]o externa/i;
  for (const [nome, texto] of Object.entries(textos)) {
    assert.doesNotMatch(texto, proibido, `${nome}: afirma que nao ha analytics/requisicao externa`);
  }
  // O JSON-LD tem que dizer o mesmo que o texto visivel: o unico acesso externo e' o beacon.
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(PAGINAS["public/sobre/index.html"])![1]);
  const respostas = JSON.stringify(ld);
  assert.match(respostas, /Cloudflare Web Analytics, sem cookies/);
});
