import { defineCollection } from 'astro:content';
// No Astro 7 o `z` vem do próprio zod v4, não mais de 'astro:content'.
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
import { CATEGORIAS, SITE_AUTHOR_PADRAO } from './consts';

const posts = defineCollection({
  loader: glob({ base: './src/content/posts', pattern: '**/*.{md,mdx}' }),
  schema: ({ image }) =>
    z.object({
      /** Título do post — vira o <h1> e o <title> da página. */
      title: z.string(),
      /** Resumo curto: aparece nos cards e na meta description. */
      description: z.string(),
      /** Data de publicação (ex.: 2026-08-12). */
      pubDate: z.coerce.date(),
      /** Data da última atualização, se houver. */
      updatedDate: z.coerce.date().optional(),
      /**
       * Categoria do post. Vale só o que estiver publicado em
       * `src/dados/categorias.json` — errar o nome derruba o build de
       * propósito, em vez de criar uma categoria fantasma sem página.
       */
      category: z.string().refine((valor) => CATEGORIAS.includes(valor), {
        message: `categoria inexistente. Use exatamente uma destas: ${CATEGORIAS.join(
          ', ',
        )}. Para criar outra, cadastre em src/dados/categorias.json.`,
      }),
      tags: z.array(z.string()).optional(),
      /**
       * Caminho da imagem de capa, relativo ao arquivo .md
       * (ex.: "../../assets/posts/minha-capa.jpg").
       * O Astro otimiza a imagem automaticamente no build.
       */
      coverImage: image(),
      /** Texto alternativo da capa — obrigatório por acessibilidade. */
      coverImageAlt: z.string(),
      author: z.string().default(SITE_AUTHOR_PADRAO),
      /** Marque como true para o post aparecer em destaque na home. */
      featured: z.boolean().default(false),
      /** Deixe true para esconder o post do site sem apagar o arquivo. */
      draft: z.boolean().default(false),
      /**
       * Produtos de afiliado deste post, pelos slugs do catálogo do painel
       * (tools/painel/produtos-afiliados.json). Viram o bloco "Onde comprar",
       * logo abaixo da lista de materiais. O painel preenche este campo.
       */
      materiais: z.array(z.string()).optional(),
      /**
       * Link do vídeo deste tutorial no YouTube (ex.: https://youtu.be/...).
       * Quando preenchido, renderiza o player incorporado no topo do post.
       */
      videoUrl: z.url().optional(),
    }),
});

export const collections = { posts };
