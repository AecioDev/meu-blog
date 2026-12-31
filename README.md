# Crescendo na Obra

Blog sobre cuidar da própria casa, feito pra quem acabou de sair da casa dos pais
e descobriu que agora o cano que vaza é problema seu. Tutoriais simples, dicas de
economia e notícias de manutenção residencial — em português de gente.

Construído com **Astro + TypeScript + Tailwind CSS**, gerando site estático
(sem servidor), pronto pra Vercel.

---

## Rodando na sua máquina

Você precisa do [Node.js](https://nodejs.org) **22.19.0 ou superior** (o Node 24
LTS também serve). A versão está fixada em `engines` no `package.json` e no
`.nvmrc`; se o `npm install` reclamar de `EBADENGINE`, é o seu Node que está
atrás.

```bash
npm install
```

```bash
npm run dev
```

O site sobe em **http://localhost:4321**. Salvou um arquivo, a página atualiza
sozinha.

## Comandos

| Comando | O que faz |
| --- | --- |
| `npm install` | Instala as dependências |
| `npm run dev` | Sobe o servidor local em `localhost:4321` |
| `npm run build` | Gera o site final na pasta `dist/` |
| `npm run preview` | Serve a pasta `dist/` pra você conferir o build |
| `npm run check` | Verifica erros de TypeScript e dos arquivos `.astro` |
| `npm run gerar-capa` | Gera uma imagem de capa no estilo do blog (veja abaixo) |
| `npm run otimizar-imagem` | Redimensiona uma imagem antes de ela entrar no repositório |

> **Sobre o `npm run check`:** ele exige TypeScript 6.x. O projeto já vem com a
> versão certa fixada — o TypeScript 7 (compilador nativo) ainda não expõe a API
> que o `astro check` usa.

## Gerando o build

```bash
npm run build
```

Tudo sai em `dist/`: HTML estático, imagens otimizadas em WebP, `sitemap-index.xml`
e `rss.xml`. É só isso que vai pro ar.

---

## Como escrever um post

Cada post é uma pasta dentro de `src/content/posts/`, com o texto e as imagens
juntos. **O nome da pasta vira a URL:**

```
src/content/posts/
└── minha-dica-legal/       ← vira /posts/minha-dica-legal/
    ├── index.md            ← o texto
    ├── capa.jpg            ← imagem de capa
    └── passo-1.jpg         ← outras imagens do post (opcional)
```

Use só minúsculas, números e hífen no nome da pasta — sem acento e sem espaço.

```markdown
---
title: 'Como desentupir a pia sem produto químico'
description: 'Resumo curto que aparece no card e no Google. Uma ou duas frases.'
pubDate: 2026-09-01
updatedDate: 2026-09-10        # opcional
category: 'Hidráulica'
tags: ['pia', 'entupimento']   # opcional
coverImage: './capa.jpg'
coverImageAlt: 'Descrição da imagem para quem não enxerga'
author: 'Nome do colaborador'   # só se não for do editor; sem isso, usa o padrão
featured: false                       # true = aparece em destaque na home
draft: false                          # true = some do site sem apagar o arquivo
---

Seu texto aqui, em Markdown normal.
```

### Sobre os campos

| Campo | Obrigatório | Detalhe |
| --- | --- | --- |
| `title` | sim | Vira o `<h1>` e o `<title>` da página |
| `description` | sim | Usado na meta description e nos cards |
| `pubDate` | sim | Formato `AAAA-MM-DD` |
| `updatedDate` | não | Mostra "Atualizado em..." no post |
| `category` | sim | Cria a página `/categoria/...` automaticamente |
| `tags` | não | Lista de strings |
| `coverImage` | sim | Relativo à pasta do post (`./capa.jpg`) |
| `coverImageAlt` | sim | Acessibilidade — descreva a imagem de verdade |
| `author` | não | Padrão: o editor, "Aécio Miranda" (`src/consts.ts`) |
| `featured` | não | Padrão `false` |
| `draft` | não | Padrão `false` |

### Sobre as imagens de capa

Guarde as imagens dentro da pasta do próprio post (e **não** em `public/`).
Assim o Astro otimiza tudo no build: converte pra WebP, redimensiona e gera as
versões responsivas sozinho. O ideal é enviar a capa em **1200×630**.

Vale tanto pra capa quanto pras imagens no meio do texto:

```markdown
![Descrição da imagem](./passo-1.jpg)
```

⚠️ Caminho absoluto (`/imagens/capa.jpg`) **não dá erro de build**, mas a capa
fica quebrada no site e some do compartilhamento. Use sempre `./`.

Se você errar o caminho ou esquecer um campo obrigatório, o build falha com uma
mensagem dizendo exatamente qual post e qual campo — de propósito, pra nada
quebrado ir pro ar.

### Categoria nova

Categoria não se inventa no frontmatter: o schema valida contra a lista
oficial, e nome fora dela derruba o build com o aviso do que era esperado.
Isso é de propósito — antes, um erro de digitação criava uma categoria
fantasma, com página vazia e sem link em lugar nenhum.

A lista mora em **`src/dados/categorias.json`**, e é a única fonte de verdade:
dela saem o menu do topo, a cor e o emoji, a validação dos posts e o
formulário de pauta do painel. Cadastre a nova assim:

```json
{
  "nome": "Jardim",
  "slug": "jardim",
  "publica": true,
  "emoji": "🌱",
  "chip": "bg-menta-600 text-white",
  "barra": "bg-menta-500"
}
```

- **`slug`** precisa bater com o nome sem acento e com hífen (`Dicas Gerais` →
  `dicas-gerais`) — é o que vai na URL `/categoria/<slug>/`.
- **`chip`** e **`barra`** são classes do Tailwind; use as cores já definidas
  em `src/styles/global.css` para não fugir da paleta.
- **`publica: false`** deixa a categoria preparada sem colocá-la no ar: o
  estilo já existe, mas ela fica fora do menu e o schema recusa posts que a
  usem. É o caso de "Móveis" hoje.

Feito isso, a página de listagem, a contagem na lateral e o link no menu
aparecem sozinhos. Vale avisar os agentes de conteúdo? Não precisa — eles
leem esse mesmo arquivo.

---

## Home: celular e desktop mostram coisas diferentes

A home tem duas montagens, decididas só por CSS (`lg:hidden` e
`hidden lg:block`) — não há JavaScript nem clique envolvido:

| Celular | Desktop |
| --- | --- |
| Hero | Hero |
| Post mais recente, card grande | "Comece por aqui" (posts `featured`) |
| Mais vistos | Publicados recentemente |
| Anúncio (faixa horizontal) | — |
| No que você quer mexer hoje | No que você quer mexer hoje |
| Anúncio (quadrado) | — |
| Newsletter | — |
| Rodapé | Rodapé + barra lateral completa |

No celular a barra lateral da home some (`comSidebarMobile={false}` no
layout), porque os blocos dela já entram no fluxo da página, em outra ordem.
Nas demais páginas ela aparece normalmente, empilhada abaixo do conteúdo.

Se mudar a ordem, mexa nos comentários numerados do `src/pages/index.astro` —
eles marcam cada bloco.

## Gerando uma capa

Se você não tiver uma foto pronta, dá pra gerar uma ilustração no estilo das
capas atuais:

```bash
node scripts/gerar-capa.js --tema torneira --saida src/content/posts/meu-post/capa.jpg
```

Para ver os temas disponíveis:

```bash
node scripts/gerar-capa.js --listar
```

| Tema | Combina com |
| --- | --- |
| `torneira` | Hidráulica |
| `rolo` | Pintura |
| `lampada` | Elétrica |
| `caixa` | Dicas Gerais |
| `marca` | capa padrão de compartilhamento |

O script só desenha formas geométricas — não depende de fonte instalada, então
a saída é igual em qualquer máquina. A paleta dele espelha os tokens de
`src/styles/global.css`; se mudar as cores lá, atualize no script também.

Ele não sobrescreve arquivo existente sem `--forcar`, e aceita `--largura` e
`--altura` se precisar de outro formato. Para criar um tema novo, copie um dos
existentes dentro de `scripts/gerar-capa.js` e troque o desenho.

## Antes de commitar uma imagem

Imagem vinda de gerador costuma ter vários MB. O site não sofre com isso (o
Astro redimensiona e converte para WebP no build), mas o **Git guarda cada
versão para sempre** — e binário não comprime entre commits.

Por isso, imagem que vai entrar em `src/content/posts/` passa antes por:

```bash
node scripts/otimizar-imagem.js --entrada drafts/meu-post/capa.jpg --saida src/content/posts/meu-post/capa.jpg --tipo capa
```

`--tipo capa` corta para 1200x630 (formato de compartilhamento);
`--tipo conteudo` só limita a largura a 1200, mantendo a proporção — use nas
imagens do meio do post. Uma capa de 1,75 MB costuma sair com 26 KB, sem
diferença visível.

Imagem que já for pequena não é ampliada, e GIF animado mantém os quadros.
Guarde os originais em alta na pasta `drafts/`, que fica fora do Git.

## Organização das pastas

```
src/
├── components/         Peças reutilizáveis da interface
├── content/posts/      Um post por pasta: index.md + imagens
├── layouts/            Estrutura das páginas
├── pages/              Cada arquivo aqui vira uma rota
│   ├── index.astro                 /
│   ├── sobre.astro                 /sobre
│   ├── contato.astro               /contato
│   ├── 404.astro                   página de erro
│   ├── rss.xml.ts                  /rss.xml
│   ├── posts/[...slug].astro       /posts/nome-do-post
│   └── categoria/[slug].astro      /categoria/hidraulica
├── styles/global.css   Cores, fontes e estilos base
├── utils/posts.ts      Funções que buscam e organizam os posts
├── consts.ts           Nome do site, menu, cores das categorias
└── content.config.ts   Regras do frontmatter dos posts

public/                 Arquivos servidos como estão (favicon, robots.txt)
scripts/                Utilitários de apoio (gerador de capa)
```

## Onde mexer pra personalizar

| Quero mudar | Arquivo |
| --- | --- |
| Nome, descrição, menu, redes | `src/consts.ts` |
| Cores e fontes | `src/styles/global.css` (bloco `@theme`) |
| Domínio do site | `astro.config.mjs` (campo `site`) e `public/robots.txt` |
| Texto da página Sobre | `src/pages/sobre.astro` |
| Campos do post | `src/content.config.ts` |

---

## O que ainda está mockado

Três partes têm a interface pronta, mas ainda não se conectam a nada. Cada
arquivo tem um comentário no topo explicando exatamente como ligar:

- **`src/components/MostViewed.astro`** — "Mais vistos" usa uma lista fixa de
  slugs. Depois, troque pela API do Plausible ou GA4.
- **`src/components/NewsletterBox.astro`** — captura de e-mail. Falta apontar o
  `action` do formulário pro Mailchimp, Buttondown ou ConvertKit.
- **`src/pages/contato.astro`** — formulário de contato. Falta apontar pro
  Formspree, Web3Forms ou uma função da Vercel.
- **`src/components/AdSlot.astro`** — espaço de anúncio. Falta o script do
  Google AdSense.

## SEO que já vem funcionando

- Title, description e canonical por página
- Open Graph e Twitter Card usando a capa do post
- `sitemap.xml` e `rss.xml` gerados no build
- `robots.txt`
- Dados estruturados JSON-LD (`BlogPosting` e `BreadcrumbList`)
- Favicon, ícones e `site.webmanifest`

**Antes de publicar:** troque o domínio no campo `site` do `astro.config.mjs` e
no `public/robots.txt`. Sem isso, o sitemap e as tags de compartilhamento vão
apontar pro endereço de exemplo.

---

## Publicando na Vercel

O projeto é estático — não precisa de adapter nem configuração extra.

1. Suba o repositório pro GitHub
2. Na Vercel, importe o repositório
3. A Vercel detecta o Astro sozinha (build: `npm run build`, saída: `dist`)
4. Deploy

### Sobre a barra no fim da URL

As URLs do site terminam com barra (`/sobre/`, `/categoria/pintura/`). Isso está
fixado em dois lugares que precisam continuar combinando:

- `vercel.json` → `"trailingSlash": true`
- `astro.config.mjs` → `trailingSlash: 'always'`

Se os dois divergirem, cada tag canonical passa a apontar pra uma URL que
redireciona — o site funciona, mas o sinal que chega no Google fica sujo. Por
isso o servidor local também exige a barra: link interno escrito errado vira 404
no `npm run dev`, antes de ir pro ar.

### Domínio próprio

Ao trocar pro domínio final, ajuste o campo `site` no `astro.config.mjs` e o
`Sitemap:` no `public/robots.txt` — sempre com `https://` na frente.

Escolha também se o domínio principal é com ou sem `www` e use exatamente a
mesma forma no `site`. Se a Vercel redireciona pra `www` mas o `site` diz o
contrário, as canonicals brigam com o redirecionamento.

Vale apontar o DNS e confirmar o domínio ativo na Vercel **antes** de trocar o
`site`: publicar canonicals pra um domínio que ainda não resolve dá trabalho
pra desfazer no Search Console.

## Acessibilidade

O projeto foi validado com contraste mínimo AA (WCAG) em todas as páginas,
hierarquia de headings correta, `alt` em todas as imagens, foco visível pelo
teclado e link "pular para o conteúdo". Ao criar posts novos, o principal
cuidado é **escrever um `coverImageAlt` que descreva a imagem de verdade** e não
pular níveis de heading no Markdown (depois do `#` do título, use `##`).
