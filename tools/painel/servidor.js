/**
 * Painel de produção do Crescendo na Obra.
 *
 * Ferramenta local, de uso pessoal. NÃO faz parte do site: mora fora de
 * `src/` e `public/`, então o build do Astro (e o deploy da Vercel) ignora
 * esta pasta por completo.
 *
 * Sobe com `npm run painel` e abre em http://localhost:5173.
 *
 * Não guarda estado próprio dos posts: a cada carregamento ele relê
 * `drafts/`, `src/content/posts/` e o histórico do Git, e deduz em que
 * etapa cada post está. Os únicos arquivos que ele grava são as pautas
 * (intenção, que não existe em lugar nenhum ainda) e o catálogo de
 * produtos de afiliado.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..', '..');
const PASTA_DRAFTS = path.join(RAIZ, 'drafts');
const PASTA_POSTS = path.join(RAIZ, 'src', 'content', 'posts');
const ARQ_PAUTAS = path.join(AQUI, 'pautas.json');
const ARQ_PRODUTOS = path.join(AQUI, 'produtos-afiliados.json');
const ARQ_COMENTARIOS = path.join(AQUI, 'comentarios.json');

const PORTA = Number(process.env.PORTA_PAINEL) || 5173;

/**
 * As categorias vêm de `src/dados/categorias.json`, a mesma fonte que o site
 * usa. Lido aqui com `readFileSync` porque o painel é Node puro e não passa
 * pelo compilador do Astro — não dá para importar `src/consts.ts` daqui.
 * Só entram as públicas: categoria preparada mas fora do ar não deve aparecer
 * no formulário de pauta.
 */
const ARQ_CATEGORIAS = path.join(RAIZ, 'src', 'dados', 'categorias.json');

/** Lê as categorias públicas direto do JSON (reflete categorias criadas sem reiniciar). */
function lerCategoriasPublicas() {
  const lista = lerJson(ARQ_CATEGORIAS, []);
  return lista.filter((c) => c.publica).map((c) => c.nome);
}

const PALETA_NOVA_CATEGORIA = [
  { chip: 'bg-ceu-600 text-white', barra: 'bg-ceu-500' },
  { chip: 'bg-uva-600 text-white', barra: 'bg-uva-500' },
  { chip: 'bg-obra-600 text-white', barra: 'bg-obra-500' },
  { chip: 'bg-menta-600 text-white', barra: 'bg-menta-500' },
  { chip: 'bg-tijolo-700 text-white', barra: 'bg-tijolo-500' },
];

/**
 * Link de afiliado envelhece: oferta expira, produto sai de linha. A ideia é
 * passar o olho toda semana, e não deixar passar de duas.
 * Mexer aqui muda o alerta do painel.
 */
const DIAS_PARA_CONFERIR = 7;
const DIAS_ATRASADO = 15;

/**
 * Lojas do programa de afiliados. Para incluir outra, basta acrescentar aqui
 * e no formulário do painel.
 *
 * Um produto é considerado resolvido com **pelo menos um** link: nem todo
 * item existe nas três, e exigir todas deixaria o painel gritando pendência
 * para sempre. As lojas que faltam aparecem como informação, não como erro.
 */
const LOJAS = [
  { campo: 'linkAmazon', nome: 'Amazon' },
  { campo: 'linkMercadoLivre', nome: 'Mercado Livre' },
  { campo: 'linkShopee', nome: 'Shopee' },
];

/** Quais lojas este produto já tem link, e quais faltam. */
function situacaoDeLojas(produto) {
  const tem = [];
  const faltam = [];
  for (const loja of LOJAS) {
    if (String(produto[loja.campo] || '').trim()) tem.push(loja.nome);
    else faltam.push(loja.nome);
  }
  return { tem, faltam };
}

/** Etapas do pipeline, na ordem em que aparecem no quadro. */
/**
 * O quadro é lista de trabalho, não linha do tempo: uma pendência tem
 * precedência sobre o estado do post. Post já no ar que ainda deve algo
 * aparece na coluna do que falta, com o aviso de que está publicado — senão
 * as colunas de pendência ficariam sempre vazias e não serviriam para nada.
 *
 * As etapas de produção viraram uma só: entre criar o rascunho e montar na
 * collection costuma passar uma sessão inteira, e três colunas para isso
 * ficavam vazias o tempo todo.
 */
const ETAPAS = [
  { id: 'pauta', titulo: 'Pauta definida' },
  { id: 'producao', titulo: 'Em produção' },
  { id: 'monetizacao', titulo: 'Falta link de produto' },
  { id: 'imagem', titulo: 'Falta imagem' },
  { id: 'vincular', titulo: 'Falta vincular no post' },
  { id: 'pronto', titulo: 'Pronto pra publicar' },
  { id: 'publicado', titulo: 'Publicado' },
];

// ---------------------------------------------------------------------------
// utilidades

/** "Chave de Grifo" -> "chave-de-grifo". Mesma regra do slug do blog. */
function slugificar(texto) {
  return String(texto)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Caminho relativo à raiz, sempre com barra normal (Windows usa ). */
function caminhoRelativo(alvo) {
  return path.relative(RAIZ, alvo).split(path.sep).join('/');
}

function lerJson(arquivo, padrao) {
  try {
    return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch {
    return padrao;
  }
}

function gravarJson(arquivo, dados) {
  fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2) + '\n');
}

function existe(caminho) {
  try {
    fs.accessSync(caminho);
    return true;
  } catch {
    return false;
  }
}

/** Roda git e devolve a saída; string vazia se o comando falhar. */
function git(args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: RAIZ }, (erro, saida) => {
      resolve(erro ? '' : saida.trim());
    });
  });
}

// ---------------------------------------------------------------------------
// leitura dos posts

/**
 * Lê o frontmatter de um `index.md` publicado. Só os campos que o painel
 * usa — não é um parser de YAML completo, e não precisa ser.
 */
function lerFrontmatter(texto) {
  const fim = texto.indexOf('\n---', 4);
  if (!texto.startsWith('---') || fim === -1) return { dados: {}, corpo: texto };

  const bloco = texto.slice(3, fim);
  const corpo = texto.slice(fim + 4);
  const dados = {};

  for (const linha of bloco.split('\n')) {
    const sep = linha.indexOf(':');
    if (sep < 1) continue;
    const chave = linha.slice(0, sep).trim();
    let valor = linha.slice(sep + 1).trim();
    if (
      (valor.startsWith("'") && valor.endsWith("'")) ||
      (valor.startsWith('"') && valor.endsWith('"'))
    ) {
      valor = valor.slice(1, -1);
    }
    dados[chave] = valor;
  }
  return { dados, corpo };
}

/**
 * Lê o cabeçalho do rascunho do redator, que usa "CAMPO: valor" em vez de
 * frontmatter YAML.
 */
function lerCabecalhoRascunho(texto) {
  const dados = {};
  const separador = texto.indexOf('\n---');
  const cabecalho = separador === -1 ? texto.slice(0, 2000) : texto.slice(0, separador);

  for (const linha of cabecalho.split('\n')) {
    const sep = linha.indexOf(':');
    if (sep < 1) continue;
    const chave = linha.slice(0, sep).trim();
    if (chave !== chave.toUpperCase()) continue; // só CAMPOS EM CAIXA ALTA
    dados[chave] = linha.slice(sep + 1).trim();
  }
  const corpo = separador === -1 ? texto : texto.slice(separador + 4);
  return { dados, corpo };
}

/**
 * Títulos de seção que costumam abrir uma lista de compras dentro do post.
 * O que está aí é material que a pessoa vai precisar comprar — ou seja,
 * exatamente o que pode virar link de afiliado.
 */
const TITULOS_DE_MATERIAL = [
  'o que você vai precisar',
  'o que voce vai precisar',
  'o que você precisa',
  'do que você vai precisar',
  'materiais',
  'material necessário',
  'lista de materiais',
  'ferramentas',
  'ferramentas necessárias',
  'o que ter em casa',
];

/** Nome de produto não passa disso; acima é frase solta da lista. */
const TAMANHO_MAXIMO_DE_NOME = 48;

/** Tira o marcador, o negrito e o motivo, sobrando só o nome do produto. */
function limparNomeDeProduto(item) {
  let nome = item.replace(/^[-*]\s*/, '');

  // "**Desentupidor de borracha** — o de cozinha" -> pega o negrito
  const negrito = nome.match(/\*\*([^*]+)\*\*/);
  if (negrito) return negrito[1].trim().replace(/[:,.]$/, '');

  // sem negrito, o nome vai até o travessão que abre a explicação
  const travessao = nome.search(/\s[—–-]\s/);
  if (travessao !== -1) nome = nome.slice(0, travessao);

  // e sem travessão, até a primeira vírgula: em "Torneira nova, claro"
  // o que interessa é o que vem antes
  const virgula = nome.indexOf(',');
  if (virgula > 0) nome = nome.slice(0, virgula);

  nome = nome
    .replace(/\([^)]*\)/g, '')
    .replace(/[[\]]/g, '')
    .replace(/\*\*/g, '')
    .trim();

  // frase comprida não é nome de produto — é instrução dentro da lista
  return nome.length > TAMANHO_MAXIMO_DE_NOME ? '' : nome;
}

/** Remove acento e pontuação, para comparar título de seção. */
function normalizar(texto) {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, '')
    .trim();
}

/**
 * Lê a lista de materiais do corpo do post: acha um título de seção que
 * anuncie compras e recolhe os itens de lista logo abaixo.
 *
 * É a segunda fonte de produto monetizável — e a que sobrevive à
 * publicação, porque "PRODUTOS RELACIONADOS" é metadado do rascunho e não
 * vai para o site.
 */
function lerMateriaisDoCorpo(texto) {
  const linhas = texto.split('\n');
  const encontrados = [];
  const alvos = TITULOS_DE_MATERIAL.map(normalizar);

  for (let i = 0; i < linhas.length; i += 1) {
    const titulo = linhas[i].match(/^#{2,4}\s+(.*)$/);
    if (!titulo) continue;

    const limpo = normalizar(titulo[1]);
    if (!alvos.some((alvo) => limpo.includes(alvo))) continue;

    // recolhe os itens até a próxima seção
    for (let j = i + 1; j < linhas.length; j += 1) {
      if (/^#{1,4}\s/.test(linhas[j])) break;
      if (!/^\s*[-*]\s+/.test(linhas[j])) continue;

      const nome = limparNomeDeProduto(linhas[j].trim());
      if (nome && nome.length > 2) encontrados.push(nome);
    }
  }
  return encontrados;
}

/**
 * Extrai a seção PRODUTOS RELACIONADOS.
 * Formato de cada linha: `- nome (marcação) — motivo`
 */
function lerProdutosCitados(texto) {
  const inicio = texto.indexOf('PRODUTOS RELACIONADOS');
  if (inicio === -1) return [];

  const linhas = texto.slice(inicio).split('\n').slice(1);
  const produtos = [];

  for (const linha of linhas) {
    const limpa = linha.trim();
    if (!limpa) {
      if (produtos.length) break; // linha vazia depois de já ter itens = fim da lista
      continue;
    }
    if (!limpa.startsWith('-')) break;

    let item = limpa.replace(/^-\s*/, '');
    // separa o motivo, que vem depois de travessão
    const travessao = item.search(/\s[—–-]\s/);
    if (travessao !== -1) item = item.slice(0, travessao);
    // remove marcações do tipo (já cadastrado)
    const nome = item.replace(/\([^)]*\)/g, '').replace(/[\[\]]/g, '').trim();
    if (nome) produtos.push(nome);
  }
  return produtos;
}

/**
 * Junta as duas fontes de produto sem repetir, marcando de onde cada um veio.
 * Quando o mesmo item aparece nas duas, vale "sugerido" — é a intenção
 * explícita do redator, e costuma trazer o nome mais completo.
 */
function juntarProdutos(sugeridos, materiais) {
  const juntos = new Map();

  for (const nome of sugeridos) {
    const chave = slugificar(nome);
    if (chave) juntos.set(chave, { nome, origem: 'sugerido' });
  }
  for (const nome of materiais) {
    const chave = slugificar(nome);
    if (chave && !juntos.has(chave)) juntos.set(chave, { nome, origem: 'material' });
  }
  return [...juntos.values()];
}

/**
 * Data que representa o post para ordenar o painel. Usa a data de publicação
 * quando existe; senão, quando o arquivo foi mexido pela última vez.
 */
function dataDoPost(pubDate, arquivo) {
  const doFrontmatter = String(pubDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(doFrontmatter)) return doFrontmatter.slice(0, 10);
  try {
    return fs.statSync(arquivo).mtime.toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

/** Confere se o rascunho tem tudo que a publicação vai exigir. */
function rascunhoCompleto(dados, corpo) {
  const temTitulo = Boolean(dados['TÍTULO'] || dados['TITULO']);
  const temDescricao = Boolean(dados['DESCRIÇÃO'] || dados['DESCRICAO']);
  const temCategoria = lerCategoriasPublicas().includes((dados['CATEGORIA'] || '').trim());
  const temCorpo = corpo.trim().length > 400;
  return temTitulo && temDescricao && temCategoria && temCorpo;
}

/** Lista os rascunhos, aceitando `<slug>/post.md` e `<slug>.md`. */
function lerRascunhos() {
  if (!existe(PASTA_DRAFTS)) return new Map();
  const mapa = new Map();

  for (const entrada of fs.readdirSync(PASTA_DRAFTS, { withFileTypes: true })) {
    if (entrada.name.startsWith('_') || entrada.name.startsWith('.')) continue;

    let arquivo = null;
    let pasta = null;

    if (entrada.isDirectory()) {
      pasta = path.join(PASTA_DRAFTS, entrada.name);
      for (const nome of ['post.md', 'index.md', `${entrada.name}.md`]) {
        if (existe(path.join(pasta, nome))) {
          arquivo = path.join(pasta, nome);
          break;
        }
      }
    } else if (entrada.name.endsWith('.md')) {
      arquivo = path.join(PASTA_DRAFTS, entrada.name);
    }
    if (!arquivo) continue;

    const slug = entrada.isDirectory() ? entrada.name : entrada.name.replace(/\.md$/, '');
    const texto = fs.readFileSync(arquivo, 'utf8');
    const { dados, corpo } = lerCabecalhoRascunho(texto);

    mapa.set(slug, {
      slug,
      arquivo,
      pasta,
      texto,
      corpo,
      titulo: dados['TÍTULO'] || dados['TITULO'] || slug,
      descricao: dados['DESCRIÇÃO'] || dados['DESCRICAO'] || '',
      categoria: (dados['CATEGORIA'] || '').trim(),
      completo: rascunhoCompleto(dados, corpo),
      data: dataDoPost(dados['DATA'], arquivo),
      produtos: juntarProdutos(lerProdutosCitados(texto), lerMateriaisDoCorpo(corpo)),
      temPromptsPendentes: pasta ? existe(path.join(pasta, 'prompts-imagens.md')) : false,
      textoPronto: pasta ? existe(path.join(pasta, ARQ_ORIGINAL)) : false,
    });
  }
  return mapa;
}

/** Lista os posts que já estão na collection do Astro. */
function lerPublicados() {
  if (!existe(PASTA_POSTS)) return new Map();
  const mapa = new Map();

  for (const entrada of fs.readdirSync(PASTA_POSTS, { withFileTypes: true })) {
    if (!entrada.isDirectory()) continue;
    const pasta = path.join(PASTA_POSTS, entrada.name);
    const arquivo = path.join(pasta, 'index.md');
    if (!existe(arquivo)) continue;

    const texto = fs.readFileSync(arquivo, 'utf8');
    const { dados, corpo } = lerFrontmatter(texto);

    // slugs já gravados no frontmatter, para saber o que falta vincular
    const jaVinculados = [];
    let dentroDeMateriais = false;
    for (const bruta of texto.split('\n')) {
      const linha = bruta.replace(/\r$/, '');
      if (linha.startsWith('materiais:')) { dentroDeMateriais = true; continue; }
      if (dentroDeMateriais) {
        const item = linha.match(/^\s+-\s+(.+)$/);
        if (item) { jaVinculados.push(item[1].trim()); continue; }
        dentroDeMateriais = false;
      }
    }

    // "PRODUTOS RELACIONADOS" é metadado de produção e não vai para o site,
    // então some quando o post é publicado. O rascunho, quando ainda existe,
    // guarda a sugestão do redator — vale recuperar de lá.
    const rascunho = path.join(PASTA_DRAFTS, entrada.name, 'post.md');
    const sugeridos = existe(rascunho)
      ? lerProdutosCitados(fs.readFileSync(rascunho, 'utf8'))
      : [];

    mapa.set(entrada.name, {
      slug: entrada.name,
      arquivo,
      pasta,
      texto,
      corpo,
      titulo: dados.title || entrada.name,
      descricao: dados.description || '',
      categoria: dados.category || '',
      ehRascunho: String(dados.draft).trim() === 'true',
      jaVinculados,
      data: dataDoPost(dados.pubDate, arquivo),
      produtos: juntarProdutos(
        [...lerProdutosCitados(texto), ...sugeridos],
        lerMateriaisDoCorpo(corpo)
      ),
      temPromptsPendentes: existe(path.join(pasta, 'prompts-imagens.md')),
      temBannerPendente: texto.includes('[BANNER DE ANÚNCIO PENDENTE]'),
    });
  }
  return mapa;
}

// ---------------------------------------------------------------------------
// conteúdo pronto (o autor já escreveu; o redator só revisa)

/** Cópia intacta do texto colado no painel, ao lado do `post.md`. */
const ARQ_ORIGINAL = 'original-autor.md';

/** Blocos de metadado que podem vir depois do artigo, separados por "---". */
const METADADO_DE_PRODUCAO =
  /^(ISCA DE CADASTRO|PRODUTOS RELACIONADOS|BRIEFING PARA A ETAPA VISUAL)\b/;

/**
 * Troca o separador "---" do meio do artigo por "***", que o Markdown trata
 * igual. No `post.md` um "---" isolado quer dizer "acabou o artigo", então
 * deixá-lo faria a pré-visualização cortar o texto ali. Fica de fora o "---"
 * que abre metadado de produção, o que está dentro de bloco de código e o
 * que vem colado embaixo de uma linha (aí ele é marcação de subtítulo).
 */
function protegerSeparadores(texto) {
  const linhas = texto.split('\n');
  let emCodigo = false;
  return linhas
    .map((linha, i) => {
      if (/^\s*```/.test(linha)) emCodigo = !emCodigo;
      if (emCodigo || !/^-{3,}\s*$/.test(linha)) return linha;
      if (i > 0 && linhas[i - 1].trim()) return linha;
      const seguinte = linhas.slice(i + 1).find((l) => l.trim()) || '';
      return METADADO_DE_PRODUCAO.test(seguinte.trim()) ? linha : '***';
    })
    .join('\n');
}

/**
 * Separa o texto colado em metadado e corpo. Aceita texto puro, frontmatter
 * YAML e o cabeçalho "TÍTULO: ..." dos rascunhos. O "# Título" da primeira
 * linha sai do corpo porque o layout do blog já escreve o <h1>. Fora isso o
 * texto não é alterado.
 */
function separarConteudoPronto(bruto) {
  const original = String(bruto || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  let corpo = original;
  let dados = {};

  if (/^---\s*\n/.test(corpo)) {
    const lido = lerFrontmatter(corpo);
    if (lido.dados.title || lido.dados.description) ({ dados, corpo } = lido);
  } else if (/^T[ÍI]TULO:/.test(corpo) && corpo.includes('\n---')) {
    ({ dados, corpo } = lerCabecalhoRascunho(corpo));
  }
  corpo = corpo.trim();

  let tituloDoCorpo = '';
  const h1 = corpo.match(/^#\s+(.+)(?:\n|$)/);
  if (h1) {
    tituloDoCorpo = h1[1].replace(/\*\*/g, '').trim();
    corpo = corpo.slice(h1[0].length).trim();
  }

  const campo = (...nomes) => {
    const valor = nomes.map((n) => dados[n]).find(Boolean) || '';
    return /^[>|]-?$/.test(valor) ? '' : valor; // YAML em várias linhas: não lido
  };

  return {
    original: original + '\n',
    corpo: protegerSeparadores(corpo),
    titulo: campo('title', 'TÍTULO', 'TITULO') || tituloDoCorpo,
    descricao: campo('description', 'DESCRIÇÃO', 'DESCRICAO'),
    categoria: campo('category', 'CATEGORIA'),
    tags: campo('tags', 'TAGS').replace(/[[\]"']/g, '').trim(),
    capa: campo('SUGESTÃO DE IMAGEM DE CAPA'),
    altCapa: campo('coverImageAlt', 'ALT TEXT DA IMAGEM'),
  };
}

/**
 * Lê do formulário de pauta o texto pronto, se houver. O que foi digitado
 * nos campos vence o que veio dentro do texto colado.
 */
function lerProntoDoFormulario(corpo) {
  if (!corpo.textoPronto) return null;
  const pronto = separarConteudoPronto(corpo.conteudo);
  corpo.titulo = String(corpo.titulo || '').trim() || pronto.titulo;
  if (!corpo.categoria && lerCategoriasPublicas().includes(pronto.categoria)) {
    corpo.categoria = pronto.categoria;
  }
  // a descrição ocupa uma linha só no cabeçalho do rascunho
  pronto.descricao =
    String(corpo.descricao || '').replace(/\s+/g, ' ').trim() || pronto.descricao;
  return pronto;
}

/** Motivo para não gravar o texto pronto, ou '' se pode seguir. */
function impedimentoDoPronto(pronto, slug) {
  if (!pronto.corpo) return 'cole o texto do post';
  if (lerRascunhos().has(slug)) {
    return 'já existe um rascunho com esse nome em drafts/ — exclua ele no quadro ou mude o título';
  }
  if (existe(path.join(PASTA_POSTS, slug))) {
    return 'já existe um post no blog com esse endereço — mude o título';
  }
  return '';
}

// ---------------------------------------------------------------------------
// criação do rascunho

/**
 * Cria `drafts/<slug>/post.md` com o cabeçalho que o redator usa, já
 * preenchido com o que a pauta sabe. O corpo fica vazio de propósito: com
 * título mas sem descrição nem texto, o card cai em "Rascunho em andamento"
 * e só passa para "Aguardando revisão" quando estiver completo de verdade.
 *
 * Com `pronto` (ver `separarConteudoPronto`), o corpo já nasce com o texto
 * que o autor colou, e o original vai intacto para `original-autor.md`. É a
 * existência desse arquivo que marca o rascunho como "texto pronto": o
 * redator só revisa, e pode comparar com o que o autor mandou.
 */
function criarRascunho(pauta, pronto = null) {
  const slug = pauta.slug || slugificar(pauta.titulo);
  const pasta = path.join(PASTA_DRAFTS, slug);
  const arquivo = path.join(pasta, 'post.md');

  if (existe(arquivo)) {
    return { ja: true, caminho: caminhoRelativo(arquivo) };
  }

  const linhas = [
    `TÍTULO: ${pauta.titulo}`,
    `DESCRIÇÃO: ${pronto?.descricao || ''}`,
    `CATEGORIA: ${pauta.categoria || ''}`,
    `TAGS: ${pronto?.tags || ''}`,
    `SUGESTÃO DE IMAGEM DE CAPA: ${pronto?.capa || ''}`,
    `ALT TEXT DA IMAGEM: ${pronto?.altCapa || ''}`,
    '',
    '---',
    '',
  ];
  if (pronto) {
    // a observação não entra no corpo aqui: o texto é do autor e fica como
    // ele mandou. Ela segue para o redator pelo prompt do fluxo.
    linhas.push(pronto.corpo, '');
  } else if (pauta.observacao) {
    linhas.push(`<!-- da pauta: ${pauta.observacao} -->`, '');
  }

  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(arquivo, linhas.join('\n'));
  if (pronto) fs.writeFileSync(path.join(pasta, ARQ_ORIGINAL), pronto.original);

  // Experiência prática pode ser longa — vira arquivo próprio em vez de
  // comentário dentro do post.md, para o redator ler com a ferramenta
  // Read em vez do usuário colar tudo no prompt do chat.
  if (pauta.experienciaPratica && pauta.experienciaPratica.trim()) {
    fs.writeFileSync(
      path.join(pasta, 'experiencia-autor.md'),
      pauta.experienciaPratica.trim() + '\n'
    );
  }

  return { ja: false, caminho: caminhoRelativo(arquivo) };
}

// ---------------------------------------------------------------------------
// pré-visualização do rascunho
//
// Rascunho não tem rota no Astro — só entra na collection quando a skill de
// publicação move o arquivo pra `src/content/posts/`. Enquanto isso, quem
// quer ver como o texto está tomando forma só tinha o bloco de texto cru no
// detalhe do card. Isto aqui renderiza o Markdown do corpo como HTML, numa
// página própria servida pelo próprio painel — não é o site, é só uma leitura
// mais fácil do rascunho.

const ESCAPES_HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
function escaparHtml(texto) {
  return String(texto).replace(/[&<>]/g, (c) => ESCAPES_HTML[c]);
}

/**
 * O corpo do rascunho traz o artigo e, depois de um "---" isolado, os
 * metadados de produção (ISCA DE CADASTRO, PRODUTOS RELACIONADOS, BRIEFING
 * PARA A ETAPA VISUAL). Para a pré-visualização interessa só o artigo.
 */
function extrairArtigo(corpo) {
  const corte = corpo.match(/\n-{3,}\s*\n/);
  return (corte ? corpo.slice(0, corte.index) : corpo).trim();
}

/** Aplica negrito, itálico, código, link e os marcadores `[PALAVRA: texto]` de uma linha. */
function markdownInline(texto) {
  return escaparHtml(texto)
    // marcador de produção: [IMAGEM: ...], [ISCA: ...], [LINK INTERNO FUTURO: ...] etc.
    .replace(
      /\[([A-ZÀ-Ü][A-ZÀ-Ü \-]{2,}):\s*([^\]]*)\]/g,
      '<span class="marcador">🛠️ $1: $2</span>'
    )
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<![*\w])\*([^*\n]+)\*(?![*\w])/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

/**
 * Junta as linhas de um bloco de lista em itens: uma linha que começa com o
 * prefixo (`- ` ou `1. `) abre um item novo; uma linha sem prefixo é
 * continuação do item anterior, quebrada só por causa do limite de coluna
 * do arquivo.
 */
function agruparLinhasDeItem(linhas, prefixo) {
  const itens = [];
  for (const linha of linhas) {
    if (prefixo.test(linha)) {
      itens.push(linha.replace(prefixo, ''));
    } else if (itens.length) {
      itens[itens.length - 1] += ' ' + linha.trim();
    }
  }
  return itens;
}

/**
 * Resolve `./arquivo.jpg` (como o redator escreve no corpo) para a rota que
 * serve o arquivo direto de `drafts/<slug>/` — ver a rota `/rascunho-imagem/`
 * mais abaixo. `existeArquivo` diz se o arquivo já está na pasta: enquanto a
 * imagem é só uma referência escrita mas o arquivo ainda não chegou, o
 * preview mostra um aviso em vez de uma imagem quebrada.
 */
function imagemDoRascunho(slug, caminho) {
  const nomeArquivo = caminho.replace(/^\.\//, '');
  const caminhoAbsoluto = path.join(PASTA_DRAFTS, slug, nomeArquivo);
  const dentroDaPasta = caminhoAbsoluto.startsWith(path.join(PASTA_DRAFTS, slug));
  return {
    existeArquivo: dentroDaPasta && existe(caminhoAbsoluto),
    url: `/rascunho-imagem/${encodeURIComponent(slug)}/${encodeURIComponent(nomeArquivo)}`,
  };
}

/**
 * Envolve um bloco num `<div data-bloco="N">` para o script de comentários da
 * pré-visualização conseguir achar o trecho e ancorar um comentário nele. Uma
 * div (em vez do atributo direto no elemento) evita depender de qual tag o
 * bloco usa por dentro — `<ul>`/`<ol>` não podem receber filho nenhum além de
 * `<li>`, e todo o resto (`<p>`, `<h2>`, `<blockquote>`, figura, aviso de
 * imagem pendente) aceita a div sem mudar o efeito visual, já que o CSS do
 * preview seleciona por descendência (`.prosa h2`), não por filho direto.
 */
function comentavel(id, htmlInterno) {
  return `<div class="bloco-comentavel" data-bloco="${id}">${htmlInterno}</div>`;
}

/**
 * Texto escrito fora do blog costuma vir sem linha em branco entre o
 * subtítulo e o parágrafo, ou entre a frase e a lista que ela anuncia. O
 * conversor abaixo separa bloco por linha em branco, então ela é incluída
 * aqui — só para a leitura, sem mexer no arquivo.
 */
function separarBlocosColados(md) {
  return md
    .replace(/^#{1,6}\s.*$/gm, '\n$&\n')
    .split(/\n{2,}/)
    .map((bloco) => {
      const linhas = bloco.split('\n');
      const ehItem = (l) => /^\s*([-*]|\d+\.)\s+/.test(l);
      const primeiro = linhas.findIndex(ehItem);
      if (primeiro > 0) linhas.splice(primeiro, 0, '');
      return linhas.join('\n');
    })
    .join('\n\n');
}

/** Tabela Markdown (linha de títulos, linha de traços, linhas de dados). */
function tabelaParaHtml(linhas) {
  const celulas = (linha, tag) =>
    linha
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => `<${tag}>${markdownInline(c.trim())}</${tag}>`)
      .join('');
  const corpo = linhas.slice(2).map((l) => `<tr>${celulas(l, 'td')}</tr>`).join('');
  return `<table border="1" cellpadding="6" style="border-collapse:collapse"><thead><tr>${celulas(linhas[0], 'th')}</tr></thead><tbody>${corpo}</tbody></table>`;
}

/** Conversor de Markdown simples, do jeito que o Redator escreve — não é CommonMark completo. */
function markdownParaHtml(md, slug) {
  const blocos = separarBlocosColados(md).split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const html = [];
  let proximoBlocoId = 0;

  for (const bloco of blocos) {
    const linhas = bloco.split('\n');

    // wrapper do layout lado a lado (Padrão Editorial 9.16): um bloco feito
    // só de tags <div>/</div>, sem mais nada, sai como HTML puro. Não
    // precisa rastrear aninhamento aqui — o navegador fecha cada tag pela
    // ordem, e o conteúdo real (texto, imagem) chega em blocos separados,
    // processados normalmente pelo resto deste laço. Não vira comentável:
    // é só estrutura, o conteúdo em si já ganha o próprio bloco comentável.
    if (/^(<\/?div[^>]*>\s*)+$/.test(bloco)) {
      html.push(bloco);
      continue;
    }

    const titulo = bloco.match(/^(#{1,6})\s+(.*)$/);
    if (titulo && linhas.length === 1) {
      const nivel = titulo[1].length;
      html.push(comentavel(proximoBlocoId++, `<h${nivel}>${markdownInline(titulo[2])}</h${nivel}>`));
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(bloco)) {
      html.push('<hr>');
      continue;
    }

    if (linhas.length > 1 && linhas[0].includes('|') && /^[\s|:-]*-[\s|:-]*\|[\s|:-]*$/.test(linhas[1])) {
      html.push(comentavel(proximoBlocoId++, tabelaParaHtml(linhas)));
      continue;
    }

    // imagem sozinha no bloco: ![alt](./arquivo.jpg) — o redator só escreve
    // isso quando o autor já colocou o arquivo em drafts/<slug>/.
    const imagem = linhas.length === 1 && bloco.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imagem) {
      const [, alt, caminho] = imagem;
      if (!slug) {
        html.push(comentavel(proximoBlocoId++, `<p>${markdownInline(bloco)}</p>`));
        continue;
      }
      const { existeArquivo, url } = imagemDoRascunho(slug, caminho);
      if (existeArquivo) {
        html.push(
          comentavel(
            proximoBlocoId++,
            `<figure class="figura-preview"><img src="${url}" alt="${escaparHtml(alt)}" loading="lazy"></figure>`
          )
        );
      } else {
        html.push(
          comentavel(
            proximoBlocoId++,
            `<div class="imagem-pendente">🖼️ Imagem referenciada, mas ainda não está em <code>drafts/${escaparHtml(slug)}/</code>: <code>${escaparHtml(caminho)}</code> — alt: “${escaparHtml(alt)}”</div>`
          )
        );
      }
      continue;
    }

    if (linhas.every((l) => /^>\s?/.test(l))) {
      const texto = linhas.map((l) => l.replace(/^>\s?/, '')).join(' ');
      html.push(comentavel(proximoBlocoId++, `<blockquote><p>${markdownInline(texto)}</p></blockquote>`));
      continue;
    }

    // o Redator escreve com quebra de linha manual (~78 colunas): uma frase,
    // um marcador `[IMAGEM: ...]` ou um item de lista pode continuar na
    // linha seguinte sem prefixo nenhum. Juntar as linhas em texto corrido
    // antes de aplicar o markdownInline evita cortar negrito, link ou
    // marcador ao meio.
    if (/^\s*[-*]\s+/.test(linhas[0])) {
      const itens = agruparLinhasDeItem(linhas, /^\s*[-*]\s+/);
      html.push(
        comentavel(proximoBlocoId++, `<ul>${itens.map((t) => `<li>${markdownInline(t)}</li>`).join('')}</ul>`)
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(linhas[0])) {
      const itens = agruparLinhasDeItem(linhas, /^\s*\d+\.\s+/);
      html.push(
        comentavel(proximoBlocoId++, `<ol>${itens.map((t) => `<li>${markdownInline(t)}</li>`).join('')}</ol>`)
      );
      continue;
    }

    html.push(comentavel(proximoBlocoId++, `<p>${markdownInline(linhas.join(' '))}</p>`));
  }

  return html.join('\n');
}

/**
 * Script da pré-visualização: passa o mouse num parágrafo/título/lista/imagem
 * e comenta ali, sem precisar anotar "linha tal, tal trecho" em outro lugar.
 * Fica só nesta página (não no restante do painel), então é escrito sem
 * template literals — este bloco inteiro mora dentro do template literal de
 * `paginaDePreview`, e um crase aqui fecharia aquele de fora antes da hora.
 */
function scriptDeComentarios(slug) {
  return (
    '(function () {\n' +
    '  var base = "/api/rascunhos/" + encodeURIComponent(' + JSON.stringify(slug) + ') + "/comentarios";\n' +
    '\n' +
    '  function api(rota, opcoes) {\n' +
    '    opcoes = opcoes || {};\n' +
    '    opcoes.headers = { "Content-Type": "application/json" };\n' +
    '    return fetch(rota, opcoes).then(function (res) {\n' +
    '      return res.json().catch(function () { return {}; }).then(function (dados) {\n' +
    '        if (!res.ok) throw new Error(dados.erro || ("falha em " + rota));\n' +
    '        return dados;\n' +
    '      });\n' +
    '    });\n' +
    '  }\n' +
    '\n' +
    '  function trechoDoBloco(bloco) {\n' +
    '    var clone = bloco.cloneNode(true);\n' +
    '    var botao = clone.querySelector(".botao-comentar");\n' +
    '    if (botao) botao.remove();\n' +
    '    var texto = (clone.textContent || "").trim().replace(/\\s+/g, " ");\n' +
    '    return texto.length > 140 ? texto.slice(0, 140) + "…" : texto;\n' +
    '  }\n' +
    '\n' +
    '  function marcarBloco(bloco) {\n' +
    '    var id = bloco.getAttribute("data-bloco");\n' +
    '    var aindaTem = !!document.querySelector(\'.comentario-existente[data-do-bloco="\' + id + \'"]\');\n' +
    '    bloco.classList.toggle("tem-comentario", aindaTem);\n' +
    '  }\n' +
    '\n' +
    '  function caixaExistente(comentario, bloco) {\n' +
    '    var caixa = document.createElement("div");\n' +
    '    caixa.className = "comentario-existente";\n' +
    '    caixa.setAttribute("data-do-bloco", comentario.blocoId);\n' +
    '\n' +
    '    var titulo = document.createElement("strong");\n' +
    '    titulo.textContent = "Comentário de revisão";\n' +
    '    caixa.appendChild(titulo);\n' +
    '\n' +
    '    var texto = document.createElement("p");\n' +
    '    texto.className = "texto";\n' +
    '    texto.textContent = comentario.texto;\n' +
    '    caixa.appendChild(texto);\n' +
    '\n' +
    '    var acoes = document.createElement("div");\n' +
    '    acoes.className = "acoes";\n' +
    '    var excluir = document.createElement("button");\n' +
    '    excluir.type = "button";\n' +
    '    excluir.className = "botao-mini";\n' +
    '    excluir.textContent = "Excluir";\n' +
    '    excluir.addEventListener("click", function () {\n' +
    '      api(base + "/" + encodeURIComponent(comentario.id), { method: "DELETE" })\n' +
    '        .then(function () { caixa.remove(); marcarBloco(bloco); })\n' +
    '        .catch(function (e) { alert(e.message); });\n' +
    '    });\n' +
    '    acoes.appendChild(excluir);\n' +
    '    caixa.appendChild(acoes);\n' +
    '    return caixa;\n' +
    '  }\n' +
    '\n' +
    '  function abrirFormulario(bloco) {\n' +
    '    var existente = bloco.nextElementSibling;\n' +
    '    if (existente && existente.classList.contains("caixa-comentario")) {\n' +
    '      existente.remove();\n' +
    '      return;\n' +
    '    }\n' +
    '\n' +
    '    var caixa = document.createElement("div");\n' +
    '    caixa.className = "caixa-comentario";\n' +
    '\n' +
    '    var rotulo = document.createElement("p");\n' +
    '    rotulo.className = "rotulo-comentario";\n' +
    '    rotulo.textContent = "Novo comentário neste trecho";\n' +
    '    caixa.appendChild(rotulo);\n' +
    '\n' +
    '    var textarea = document.createElement("textarea");\n' +
    '    textarea.placeholder = "O que precisa ser revisado aqui?";\n' +
    '    caixa.appendChild(textarea);\n' +
    '\n' +
    '    var acoes = document.createElement("div");\n' +
    '    acoes.className = "acoes";\n' +
    '\n' +
    '    var cancelar = document.createElement("button");\n' +
    '    cancelar.type = "button";\n' +
    '    cancelar.className = "botao-mini";\n' +
    '    cancelar.textContent = "Cancelar";\n' +
    '    cancelar.addEventListener("click", function () { caixa.remove(); });\n' +
    '    acoes.appendChild(cancelar);\n' +
    '\n' +
    '    var salvar = document.createElement("button");\n' +
    '    salvar.type = "button";\n' +
    '    salvar.className = "botao-primario";\n' +
    '    salvar.textContent = "Salvar comentário";\n' +
    '    salvar.addEventListener("click", function () {\n' +
    '      var texto = textarea.value.trim();\n' +
    '      if (!texto) { textarea.focus(); return; }\n' +
    '      api(base, {\n' +
    '        method: "POST",\n' +
    '        body: JSON.stringify({\n' +
    '          blocoId: bloco.getAttribute("data-bloco"),\n' +
    '          trecho: trechoDoBloco(bloco),\n' +
    '          texto: texto,\n' +
    '        }),\n' +
    '      }).then(function (comentario) {\n' +
    '        bloco.parentNode.insertBefore(caixaExistente(comentario, bloco), caixa);\n' +
    '        caixa.remove();\n' +
    '        marcarBloco(bloco);\n' +
    '      }).catch(function (e) { alert(e.message); });\n' +
    '    });\n' +
    '    acoes.appendChild(salvar);\n' +
    '\n' +
    '    caixa.appendChild(acoes);\n' +
    '    bloco.parentNode.insertBefore(caixa, bloco.nextSibling);\n' +
    '    textarea.focus();\n' +
    '  }\n' +
    '\n' +
    '  function iniciar(comentarios) {\n' +
    '    var blocos = document.querySelectorAll(".prosa .bloco-comentavel");\n' +
    '    blocos.forEach(function (bloco) {\n' +
    '      var botao = document.createElement("button");\n' +
    '      botao.type = "button";\n' +
    '      botao.className = "botao-comentar";\n' +
    '      botao.title = "Comentar este trecho";\n' +
    '      botao.textContent = "💬";\n' +
    '      botao.addEventListener("click", function (ev) {\n' +
    '        ev.stopPropagation();\n' +
    '        abrirFormulario(bloco);\n' +
    '      });\n' +
    '      bloco.appendChild(botao);\n' +
    '    });\n' +
    '\n' +
    '    comentarios.forEach(function (comentario) {\n' +
    '      var bloco = document.querySelector(\'.prosa .bloco-comentavel[data-bloco="\' + comentario.blocoId + \'"]\');\n' +
    '      if (!bloco) return;\n' +
    '      bloco.parentNode.insertBefore(caixaExistente(comentario, bloco), bloco.nextSibling);\n' +
    '      marcarBloco(bloco);\n' +
    '    });\n' +
    '  }\n' +
    '\n' +
    '  api(base).then(iniciar).catch(function (e) {\n' +
    '    console.error("não consegui carregar comentários:", e.message);\n' +
    '    iniciar([]);\n' +
    '  });\n' +
    '})();'
  );
}

function paginaDePreview(rascunho) {
  const artigoHtml = markdownParaHtml(extrairArtigo(rascunho.corpo), rascunho.slug);
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaparHtml(rascunho.titulo)} — pré-visualização</title>
<link rel="stylesheet" href="/painel.css">
</head>
<body class="pagina-preview">
<div class="aviso-preview">Pré-visualização do rascunho, gerada pelo painel — não é o site publicado. Marcadores como <span class="marcador">🛠️ IMAGEM: ...</span> ainda não viraram conteúdo final, imagens ainda não colocadas em <code>drafts/${escaparHtml(rascunho.slug)}/</code> aparecem como aviso, e passar o mouse num trecho mostra um botão 💬 pra deixar um comentário de revisão nele.</div>
<article class="prosa">
${rascunho.categoria ? `<p class="categoria-preview">${escaparHtml(rascunho.categoria)}</p>` : ''}
<h1>${escaparHtml(rascunho.titulo)}</h1>
${rascunho.descricao ? `<p class="descricao-preview">${escaparHtml(rascunho.descricao)}</p>` : ''}
${artigoHtml}
</article>
<script>${scriptDeComentarios(rascunho.slug)}</script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// validade dos links

/** Há quantos dias os links deste produto foram conferidos. */
function diasDesde(data) {
  if (!data) return null;
  const quando = new Date(data + 'T00:00:00');
  if (Number.isNaN(quando.getTime())) return null;
  return Math.floor((Date.now() - quando.getTime()) / 86400000);
}

/**
 * Só entra na revisão o produto que já tem os dois links — produto sem link
 * é outra pendência, e aparece na lista de cadastro.
 */
function montarRevisaoDeLinks(catalogo) {
  const revisao = [];
  for (const [chave, p] of Object.entries(catalogo)) {
    // produto sem link nenhum é pendência de cadastro, não de validade
    if (!situacaoDeLojas(p).tem.length) continue;
    if (p.ignorar) continue;

    const dias = diasDesde(p.atualizadoEm);
    if (dias === null || dias < DIAS_PARA_CONFERIR) continue;

    revisao.push({
      chave,
      nome: p.nome,
      dias,
      atrasado: dias >= DIAS_ATRASADO,
    });
  }
  return revisao.sort((a, b) => b.dias - a.dias);
}

// ---------------------------------------------------------------------------
// cruzamento com o catálogo de produtos

/**
 * Para cada produto citado, decide se está resolvido, se falta link, ou se
 * nem existe no catálogo ainda.
 */
/**
 * Acha o produto no catálogo pelo nome ou por um dos apelidos.
 *
 * O post cita "Desentupidor de borracha" e o catálogo tem "Desentupidor de
 * borracha para pia" — mesmo item, nome diferente. Em vez de adivinhar por
 * semelhança, que erraria, o usuário vincula uma vez e o apelido fica
 * gravado para todos os posts.
 */
function acharNoCatalogo(nomeCitado, catalogo) {
  const chave = slugificar(nomeCitado);
  if (catalogo[chave]) return { chave, produto: catalogo[chave] };

  // a chave não muda quando o produto é renomeado, então o nome atual
  // também precisa valer
  for (const [k, produto] of Object.entries(catalogo)) {
    if (slugificar(produto.nome) === chave) return { chave: k, produto };
  }

  for (const [k, produto] of Object.entries(catalogo)) {
    const apelidos = Array.isArray(produto.apelidos) ? produto.apelidos : [];
    if (apelidos.some((a) => slugificar(a) === chave)) {
      return { chave: k, produto };
    }
  }
  return null;
}

function cruzarProdutos(citados, catalogo) {
  return citados.map(({ nome, origem }) => {
    const achado = acharNoCatalogo(nome, catalogo);
    const chave = achado ? achado.chave : slugificar(nome);
    const cadastrado = achado ? achado.produto : null;

    if (!cadastrado) {
      return { nome, chave, origem, situacao: 'nao-cadastrado' };
    }

    // item marcado como "não vale link" sai de vez das pendências:
    // detergente, pano velho e afins aparecem na lista de materiais mas
    // ninguém compra por link de afiliado
    if (cadastrado.ignorar) {
      return { nome: cadastrado.nome, chave, origem, situacao: 'ignorado' };
    }

    const { tem, faltam } = situacaoDeLojas(cadastrado);

    if (tem.length) {
      return {
        nome: cadastrado.nome,
        chave,
        situacao: 'resolvido',
        produto: cadastrado,
        lojas: tem,
        faltando: faltam,
      };
    }
    return {
      nome: cadastrado.nome,
      chave,
      situacao: 'sem-link',
      produto: cadastrado,
      faltando: faltam,
    };
  });
}

// ---------------------------------------------------------------------------
// montagem do quadro

async function montarEstado() {
  const pautas = lerJson(ARQ_PAUTAS, []);
  const catalogo = lerJson(ARQ_PRODUTOS, {});
  const comentarios = lerJson(ARQ_COMENTARIOS, {});
  const rascunhos = lerRascunhos();
  const publicados = lerPublicados();

  // um post está "publicado" quando a pasta dele já entrou no histórico do Git
  const noGit = new Set();
  for (const slug of publicados.keys()) {
    const saida = await git([
      'log',
      '--diff-filter=A',
      '--format=%H',
      '-1',
      '--',
      `src/content/posts/${slug}`,
    ]);
    if (saida) noGit.add(slug);
  }

  const cards = [];
  const vistos = new Set();

  // 1) posts que já estão na collection
  for (const [slug, post] of publicados) {
    vistos.add(slug);
    const produtos = cruzarProdutos(post.produtos, catalogo);
    const semLink = produtos.filter(
      (p) => p.situacao !== 'resolvido' && p.situacao !== 'ignorado'
    );
    const pendencias = [];

    if (semLink.length) {
      pendencias.push({
        tipo: 'monetizacao',
        texto: `${semLink.length} produto${semLink.length > 1 ? 's' : ''} sem link`,
      });
    }
    if (post.temBannerPendente) {
      pendencias.push({ tipo: 'monetizacao', texto: 'banner de anúncio pendente' });
    }
    if (post.temPromptsPendentes) {
      pendencias.push({ tipo: 'imagem', texto: 'imagens de passo pendentes' });
    }

    // produtos com link que ainda não estão gravados no frontmatter
    const comLink = [
      ...new Set(produtos.filter((p) => p.situacao === 'resolvido').map((p) => p.chave)),
    ];
    const faltaVincular = comLink.filter((c) => !post.jaVinculados.includes(c));
    if (faltaVincular.length) {
      pendencias.push({
        tipo: 'vincular',
        texto: `${faltaVincular.length} link${faltaVincular.length > 1 ? 's' : ''} pra vincular`,
      });
    }

    // pendência vem antes do estado: o quadro mostra o que falta fazer
    let etapa;
    if (semLink.length || post.temBannerPendente) etapa = 'monetizacao';
    else if (post.temPromptsPendentes) etapa = 'imagem';
    else if (faltaVincular.length) etapa = 'vincular';
    else if (noGit.has(slug)) etapa = 'publicado';
    else if (post.ehRascunho) etapa = 'producao';
    else etapa = 'pronto';

    cards.push({
      slug,
      etapa,
      titulo: post.titulo,
      categoria: post.categoria,
      descricao: post.descricao,
      origem: 'publicado',
      data: post.data,
      noAr: noGit.has(slug),
      jaVinculados: post.jaVinculados,
      caminho: path.relative(RAIZ, post.arquivo).replace(/\\/g, '/'),
      produtos,
      pendencias,
      corpo: post.corpo,
      comentarios: comentarios[slug] || [],
    });
  }

  // 2) rascunhos ainda fora da collection
  for (const [slug, rascunho] of rascunhos) {
    if (vistos.has(slug)) continue;
    vistos.add(slug);
    const produtos = cruzarProdutos(rascunho.produtos, catalogo);
    const semLink = produtos.filter(
      (p) => p.situacao !== 'resolvido' && p.situacao !== 'ignorado'
    );
    const pendencias = [];

    if (semLink.length) {
      pendencias.push({
        tipo: 'monetizacao',
        texto: `${semLink.length} produto${semLink.length > 1 ? 's' : ''} sem link`,
      });
    }
    if (rascunho.temPromptsPendentes) {
      pendencias.push({ tipo: 'imagem', texto: 'imagens de passo pendentes' });
    }

    cards.push({
      slug,
      etapa: 'producao',
      titulo: rascunho.titulo,
      categoria: rascunho.categoria,
      descricao: rascunho.descricao,
      origem: 'rascunho',
      data: rascunho.data,
      caminho: path.relative(RAIZ, rascunho.arquivo).replace(/\\/g, '/'),
      produtos,
      pendencias,
      corpo: rascunho.corpo,
      textoPronto: rascunho.textoPronto,
      observacaoDaPauta: pautas.find((p) => p.slug === slug)?.observacao || '',
      comentarios: comentarios[slug] || [],
    });
  }

  // 3) pautas que ainda não viraram rascunho
  for (const pauta of pautas) {
    const slug = pauta.slug || slugificar(pauta.titulo);
    if (vistos.has(slug)) continue;
    cards.push({
      slug,
      etapa: 'pauta',
      titulo: pauta.titulo,
      categoria: pauta.categoria || '',
      descricao: pauta.observacao || '',
      experienciaPratica: pauta.experienciaPratica || '',
      origem: 'pauta',
      data: pauta.criadaEm || '',
      idPauta: pauta.id,
      produtos: [],
      pendencias: [],
      corpo: '',
      comentarios: [],
    });
  }

  // pendências de produto agrupadas: cada produto aparece uma vez só,
  // mesmo citado em vários posts
  const porProduto = new Map();
  for (const card of cards) {
    for (const p of card.produtos) {
      if (p.situacao === 'resolvido' || p.situacao === 'ignorado') continue;
      if (!porProduto.has(p.chave)) {
        porProduto.set(p.chave, { ...p, posts: [] });
      }
      porProduto.get(p.chave).posts.push(card.titulo);
    }
  }

  // mais recentes primeiro, em qualquer lugar que a lista apareça
  cards.sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));

  return {
    etapas: ETAPAS,
    categorias: lerCategoriasPublicas(),
    cards,
    pautas,
    catalogo,
    pendenciasDeProduto: [...porProduto.values()],
    revisaoDeLinks: montarRevisaoDeLinks(catalogo),
    lojas: LOJAS,
    prazos: { conferir: DIAS_PARA_CONFERIR, atrasado: DIAS_ATRASADO },
  };
}

// ---------------------------------------------------------------------------
// servidor

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function responderJson(res, dados, status = 200) {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(corpo);
}

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let dados = '';
    req.on('data', (parte) => {
      dados += parte;
      if (dados.length > 1e6) reject(new Error('corpo grande demais'));
    });
    req.on('end', () => {
      try {
        resolve(dados ? JSON.parse(dados) : {});
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
  });
}

/**
 * Tenta extrair a URL da foto principal (`og:image` / `twitter:image`) a partir
 * de um link de produto (ex.: link curto `meli.la` do Mercado Livre).
 * Usa timeout curto para nunca travar o salvamento no painel se a loja oscilar.
 */
async function buscarImagemDoLink(url) {
  const limpa = String(url || '').trim();
  if (!/^https?:\/\/\S+/i.test(limpa)) return '';

  const controle = new AbortController();
  const tempo = setTimeout(() => controle.abort(), 6000);
  try {
    const res = await fetch(limpa, {
      redirect: 'follow',
      signal: controle.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!res.ok) return '';
    const html = await res.text();
    const padroes = [
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
    ];
    for (const re of padroes) {
      const m = html.match(re);
      if (m && m[1]) {
        const encontrada = m[1].replace(/&amp;/g, '&').trim();
        if (/^https?:\/\//i.test(encontrada)) return encontrada;
      }
    }
    return '';
  } catch {
    return '';
  } finally {
    clearTimeout(tempo);
  }
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORTA}`);
  const rota = url.pathname;

  try {
    // ---- API ----
    if (rota === '/api/estado' && req.method === 'GET') {
      return responderJson(res, await montarEstado());
    }

    if (rota.startsWith('/preview/') && req.method === 'GET') {
      const slug = decodeURIComponent(rota.slice('/preview/'.length));
      const rascunho = lerRascunhos().get(slug);
      if (!rascunho) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('rascunho não encontrado');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(paginaDePreview(rascunho));
    }

    // Serve as imagens que já estão em drafts/<slug>/, só para o preview do
    // painel conseguir mostrá-las — nunca usado pelo site publicado, que lê
    // as imagens de src/content/posts/ depois que a skill de publicação as
    // move e otimiza pra lá.
    if (rota.startsWith('/rascunho-imagem/') && req.method === 'GET') {
      const partes = rota.slice('/rascunho-imagem/'.length).split('/').map(decodeURIComponent);
      const [slug, ...resto] = partes;
      const nomeArquivo = resto.join('/');
      const pastaDoRascunho = path.join(PASTA_DRAFTS, slug || '');
      const arquivo = path.join(pastaDoRascunho, nomeArquivo || '');
      if (
        !slug ||
        !nomeArquivo ||
        !arquivo.startsWith(pastaDoRascunho) ||
        !existe(arquivo)
      ) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('imagem não encontrada');
      }
      res.writeHead(200, {
        'Content-Type': TIPOS[path.extname(arquivo).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      return res.end(fs.readFileSync(arquivo));
    }

    if (rota.startsWith('/api/rascunhos/') && rota.endsWith('/comentarios') && req.method === 'GET') {
      const slug = decodeURIComponent(rota.slice('/api/rascunhos/'.length, -'/comentarios'.length));
      const comentarios = lerJson(ARQ_COMENTARIOS, {});
      return responderJson(res, comentarios[slug] || []);
    }

    if (rota.startsWith('/api/rascunhos/') && rota.endsWith('/comentarios') && req.method === 'POST') {
      const slug = decodeURIComponent(rota.slice('/api/rascunhos/'.length, -'/comentarios'.length));
      if (!lerRascunhos().has(slug)) {
        return responderJson(res, { erro: 'rascunho não encontrado' }, 404);
      }

      const corpo = await lerCorpo(req);
      const texto = String(corpo.texto || '').trim();
      if (!texto) return responderJson(res, { erro: 'informe o comentário' }, 400);

      const comentarios = lerJson(ARQ_COMENTARIOS, {});
      const lista = comentarios[slug] || [];
      const novo = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        blocoId: String(corpo.blocoId ?? ''),
        trecho: String(corpo.trecho || '').trim(),
        texto,
        criadoEm: new Date().toISOString(),
      };
      lista.push(novo);
      comentarios[slug] = lista;
      gravarJson(ARQ_COMENTARIOS, comentarios);
      return responderJson(res, novo, 201);
    }

    // duas coisas cabem em "apagar rascunho": um comentário específico
    // (.../comentarios/<id>) ou o rascunho inteiro (a pasta em drafts/) —
    // dá pra distinguir só pelo número de segmentos depois de /api/rascunhos/
    if (rota.startsWith('/api/rascunhos/') && req.method === 'DELETE') {
      const partes = rota
        .slice('/api/rascunhos/'.length)
        .split('/')
        .map(decodeURIComponent);

      if (partes.length === 3 && partes[1] === 'comentarios') {
        const [slug, , id] = partes;
        const comentarios = lerJson(ARQ_COMENTARIOS, {});
        const lista = comentarios[slug] || [];
        const restantes = lista.filter((c) => c.id !== id);
        if (restantes.length === lista.length) {
          return responderJson(res, { erro: 'comentário não encontrado' }, 404);
        }
        comentarios[slug] = restantes;
        gravarJson(ARQ_COMENTARIOS, comentarios);
        return responderJson(res, { ok: true });
      }

      if (partes.length === 1) {
        const [slug] = partes;
        const rascunho = lerRascunhos().get(slug);
        if (!rascunho) return responderJson(res, { erro: 'rascunho não encontrado' }, 404);

        // rascunho de pasta (drafts/<slug>/) some inteiro; rascunho solto
        // (drafts/<slug>.md) é só o arquivo — `rascunho.pasta` é null nesse caso
        fs.rmSync(rascunho.pasta || rascunho.arquivo, { recursive: true, force: true });

        const comentarios = lerJson(ARQ_COMENTARIOS, {});
        if (comentarios[slug]) {
          delete comentarios[slug];
          gravarJson(ARQ_COMENTARIOS, comentarios);
        }
        return responderJson(res, { ok: true });
      }

      return responderJson(res, { erro: 'rota não encontrada' }, 404);
    }

    if (rota === '/api/categorias' && req.method === 'POST') {
      const corpo = await lerCorpo(req);
      const nome = String(corpo.nome || '').trim();
      if (!nome) return responderJson(res, { erro: 'informe o nome da categoria' }, 400);

      const slug = slugificar(nome);
      if (!slug) return responderJson(res, { erro: 'nome de categoria inválido' }, 400);

      const lista = lerJson(ARQ_CATEGORIAS, []);
      const existente = lista.find((c) => c.slug === slug);
      if (existente) {
        if (!existente.publica) {
          existente.publica = true;
          gravarJson(ARQ_CATEGORIAS, lista);
        }
        return responderJson(res, {
          categoria: existente.nome,
          categorias: lista.filter((c) => c.publica).map((c) => c.nome),
          jaExistia: true,
        });
      }

      const estilo = PALETA_NOVA_CATEGORIA[lista.length % PALETA_NOVA_CATEGORIA.length];
      const nova = {
        nome,
        slug,
        publica: true,
        emoji: '🏷️',
        icone: 'material-symbols:category-outline',
        chip: estilo.chip,
        barra: estilo.barra,
      };
      lista.push(nova);
      gravarJson(ARQ_CATEGORIAS, lista);
      return responderJson(
        res,
        {
          categoria: nova.nome,
          categorias: lista.filter((c) => c.publica).map((c) => c.nome),
          jaExistia: false,
        },
        201
      );
    }

    if (rota === '/api/pautas' && req.method === 'POST') {
      const corpo = await lerCorpo(req);
      const pronto = lerProntoDoFormulario(corpo);
      const titulo = String(corpo.titulo || '').trim();
      if (!titulo) return responderJson(res, { erro: 'informe o título da pauta' }, 400);

      const pautas = lerJson(ARQ_PAUTAS, []);
      const nova = {
        id: Date.now().toString(36),
        titulo,
        slug: slugificar(titulo),
        categoria: corpo.categoria || '',
        observacao: corpo.observacao || '',
        experienciaPratica: corpo.experienciaPratica || '',
        criadaEm: new Date().toISOString().slice(0, 10),
      };
      if (pautas.some((p) => p.slug === nova.slug)) {
        return responderJson(res, { erro: 'já existe uma pauta com esse nome' }, 409);
      }
      const impedimento = pronto && impedimentoDoPronto(pronto, nova.slug);
      if (impedimento) return responderJson(res, { erro: impedimento }, 409);

      pautas.push(nova);
      gravarJson(ARQ_PAUTAS, pautas);

      let rascunho = null;
      if (pronto || corpo.criarRascunho) rascunho = criarRascunho(nova, pronto);

      return responderJson(res, { ...nova, rascunho }, 201);
    }

    if (rota.endsWith('/rascunho') && req.method === 'POST') {
      const id = decodeURIComponent(
        rota.slice('/api/pautas/'.length, -'/rascunho'.length)
      );
      const pauta = lerJson(ARQ_PAUTAS, []).find((p) => p.id === id);
      if (!pauta) return responderJson(res, { erro: 'pauta não encontrada' }, 404);
      return responderJson(res, criarRascunho(pauta), 201);
    }

    if (rota.startsWith('/api/pautas/') && req.method === 'PUT') {
      const id = decodeURIComponent(rota.slice('/api/pautas/'.length));
      const pautas = lerJson(ARQ_PAUTAS, []);
      const pauta = pautas.find((p) => p.id === id);
      if (!pauta) return responderJson(res, { erro: 'pauta não encontrada' }, 404);

      const corpo = await lerCorpo(req);
      const pronto = lerProntoDoFormulario(corpo);
      const titulo = String(corpo.titulo || '').trim();
      if (!titulo) return responderJson(res, { erro: 'informe o título da pauta' }, 400);

      const novoSlug = slugificar(titulo);
      if (pautas.some((p) => p.id !== id && p.slug === novoSlug)) {
        return responderJson(res, { erro: 'já existe uma pauta com esse nome' }, 409);
      }

      // rascunho já criado fica onde está: renomear a pasta quebraria o que
      // o redator escreveu. O slug só muda enquanto for só pauta.
      const temRascunho = existe(path.join(PASTA_DRAFTS, pauta.slug));
      const impedimento =
        pronto && impedimentoDoPronto(pronto, temRascunho ? pauta.slug : novoSlug);
      if (impedimento) return responderJson(res, { erro: impedimento }, 409);

      pauta.titulo = titulo;
      if (!temRascunho) pauta.slug = novoSlug;
      pauta.categoria = corpo.categoria || '';
      pauta.observacao = corpo.observacao || '';
      pauta.experienciaPratica = corpo.experienciaPratica || '';

      gravarJson(ARQ_PAUTAS, pautas);
      const rascunho = pronto ? criarRascunho(pauta, pronto) : null;
      return responderJson(res, { ...pauta, slugMantido: temRascunho, rascunho });
    }

    if (rota.startsWith('/api/pautas/') && req.method === 'DELETE') {
      const id = decodeURIComponent(rota.slice('/api/pautas/'.length));
      const pautas = lerJson(ARQ_PAUTAS, []);
      const restantes = pautas.filter((p) => p.id !== id);
      if (restantes.length === pautas.length) {
        return responderJson(res, { erro: 'pauta não encontrada' }, 404);
      }
      gravarJson(ARQ_PAUTAS, restantes);
      return responderJson(res, { ok: true });
    }

    if (rota === '/api/buscar-imagem' && req.method === 'POST') {
      const corpo = await lerCorpo(req);
      const url = String(corpo.url || '').trim();
      if (!/^https?:\/\/\S+/i.test(url)) {
        return responderJson(res, { erro: 'informe um link válido (http/https)' }, 400);
      }
      const imagem = await buscarImagemDoLink(url);
      if (!imagem) {
        return responderJson(res, { erro: 'não consegui encontrar a foto nesse link' }, 404);
      }
      return responderJson(res, { imagem });
    }

    if (rota === '/api/produtos/buscar-imagens' && req.method === 'POST') {
      const catalogo = lerJson(ARQ_PRODUTOS, {});
      let atualizados = 0;
      let tentados = 0;

      for (const produto of Object.values(catalogo)) {
        if (produto.ignorar || (produto.imagem || '').trim()) continue;
        const link = (produto.linkMercadoLivre || produto.linkAmazon || '').trim();
        if (!link) continue;
        tentados += 1;
        const img = await buscarImagemDoLink(link);
        if (img) {
          produto.imagem = img;
          atualizados += 1;
        }
      }

      if (atualizados > 0) gravarJson(ARQ_PRODUTOS, catalogo);
      return responderJson(res, { ok: true, tentados, atualizados });
    }

    if (rota === '/api/produtos' && req.method === 'POST') {
      const corpo = await lerCorpo(req);
      const nome = String(corpo.nome || '').trim();
      if (!nome) return responderJson(res, { erro: 'informe o nome do produto' }, 400);

      const catalogo = lerJson(ARQ_PRODUTOS, {});
      const chave = slugificar(nome);
      const linkMercadoLivre = String(corpo.linkMercadoLivre || '').trim();
      const linkAmazon = String(corpo.linkAmazon || '').trim();
      let imagem = String(corpo.imagem || '').trim();
      if (!imagem && !corpo.ignorar && linkMercadoLivre) {
        imagem = await buscarImagemDoLink(linkMercadoLivre);
      }

      catalogo[chave] = {
        nome,
        tags: String(corpo.tags || '').trim(),
        linkAmazon,
        linkMercadoLivre,
        linkShopee: String(corpo.linkShopee || '').trim(),
        observacao: String(corpo.observacao || '').trim(),
        ignorar: Boolean(corpo.ignorar),
        destaque: Boolean(corpo.destaque),
        indicado: Boolean(corpo.indicado),
        chamada: String(corpo.chamada || '').trim(),
        imagem,
        linkVideo: String(corpo.linkVideo || '').trim(),
        postRelacionado: String(corpo.postRelacionado || '').trim(),
        apelidos: Array.isArray(corpo.apelidos)
          ? corpo.apelidos.map((a) => String(a).trim()).filter(Boolean)
          : (catalogo[chave]?.apelidos ?? []),
        atualizadoEm: new Date().toISOString().slice(0, 10),
      };
      gravarJson(ARQ_PRODUTOS, catalogo);
      return responderJson(res, { chave, ...catalogo[chave] }, 201);
    }

    if (rota.endsWith('/materiais') && req.method === 'POST') {
      const slug = decodeURIComponent(
        rota.slice('/api/posts/'.length, -'/materiais'.length)
      );
      const arquivo = path.join(PASTA_POSTS, slug, 'index.md');
      if (!existe(arquivo)) return responderJson(res, { erro: 'post não encontrado' }, 404);

      const corpo = await lerCorpo(req);
      // sem repetição: dois nomes citados no post podem apontar para o mesmo
      // produto do catálogo, e no bloco ele aparece uma vez só
      const chaves = Array.isArray(corpo.materiais)
        ? [...new Set(corpo.materiais.map((c) => String(c).trim()).filter(Boolean))]
        : [];

      const texto = fs.readFileSync(arquivo, 'utf8');
      const fim = texto.indexOf('\n---', 4);
      if (!texto.startsWith('---') || fim === -1) {
        return responderJson(res, { erro: 'frontmatter não reconhecido' }, 422);
      }

      // o arquivo pode estar em CRLF: começa depois da primeira quebra de
      // linha, seja ela qual for, em vez de contar bytes na mão
      const inicio = texto.indexOf('\n') + 1;

      // reescreve só o campo materiais, preservando o resto do frontmatter
      const linhas = texto
        .slice(inicio, fim)
        .split('\n')
        .map((l) => l.replace(/\r$/, ''));
      const semMateriais = [];
      let dentro = false;
      for (const linha of linhas) {
        if (linha.startsWith('materiais:')) { dentro = true; continue; }
        if (dentro) {
          if (/^\s+-\s/.test(linha)) continue;
          dentro = false;
        }
        semMateriais.push(linha);
      }

      if (chaves.length) {
        semMateriais.push('materiais:');
        for (const chave of chaves) semMateriais.push('  - ' + chave);
      }

      const novo = '---\n' + semMateriais.join('\n') + '\n---' + texto.slice(fim + 4);
      fs.writeFileSync(arquivo, novo);
      return responderJson(res, { ok: true, gravados: chaves.length });
    }

    if (rota.endsWith('/apelido') && req.method === 'POST') {
      const chave = decodeURIComponent(
        rota.slice('/api/produtos/'.length, -'/apelido'.length)
      );
      const catalogo = lerJson(ARQ_PRODUTOS, {});
      if (!catalogo[chave]) return responderJson(res, { erro: 'produto não encontrado' }, 404);

      const corpo = await lerCorpo(req);
      const apelido = String(corpo.apelido || '').trim();
      if (!apelido) return responderJson(res, { erro: 'informe o apelido' }, 400);

      const atuais = Array.isArray(catalogo[chave].apelidos)
        ? catalogo[chave].apelidos
        : [];
      if (!atuais.some((a) => slugificar(a) === slugificar(apelido))) {
        atuais.push(apelido);
      }
      catalogo[chave].apelidos = atuais;
      gravarJson(ARQ_PRODUTOS, catalogo);
      return responderJson(res, { ok: true, apelidos: atuais });
    }

    if (rota.endsWith('/conferir') && req.method === 'POST') {
      const chave = decodeURIComponent(
        rota.slice('/api/produtos/'.length, -'/conferir'.length)
      );
      const catalogo = lerJson(ARQ_PRODUTOS, {});
      if (!catalogo[chave]) return responderJson(res, { erro: 'produto não encontrado' }, 404);
      catalogo[chave].atualizadoEm = new Date().toISOString().slice(0, 10);
      gravarJson(ARQ_PRODUTOS, catalogo);
      return responderJson(res, { ok: true, atualizadoEm: catalogo[chave].atualizadoEm });
    }

    // edita um produto já cadastrado sem trocar a chave: renomear o produto
    // não pode virar um cadastro novo, porque a chave é o que liga o produto
    // aos posts (frontmatter `materiais:`) — igual a pauta.slug, que também
    // não muda quando só o título é corrigido depois.
    if (rota.startsWith('/api/produtos/') && req.method === 'PUT') {
      const chave = decodeURIComponent(rota.slice('/api/produtos/'.length));
      const catalogo = lerJson(ARQ_PRODUTOS, {});
      if (!catalogo[chave]) return responderJson(res, { erro: 'produto não encontrado' }, 404);

      const corpo = await lerCorpo(req);
      const nome = String(corpo.nome || '').trim();
      if (!nome) return responderJson(res, { erro: 'informe o nome do produto' }, 400);

      catalogo[chave] = {
        ...catalogo[chave],
        nome,
        tags: String(corpo.tags || '').trim(),
        linkAmazon: String(corpo.linkAmazon || '').trim(),
        linkMercadoLivre: String(corpo.linkMercadoLivre || '').trim(),
        linkShopee: String(corpo.linkShopee || '').trim(),
        observacao: String(corpo.observacao || '').trim(),
        ignorar: Boolean(corpo.ignorar),
        destaque: Boolean(corpo.destaque),
        indicado: Boolean(corpo.indicado),
        chamada: String(corpo.chamada || '').trim(),
        imagem: String(corpo.imagem || '').trim(),
        linkVideo: String(corpo.linkVideo || '').trim(),
        postRelacionado: String(corpo.postRelacionado || '').trim(),
        atualizadoEm: new Date().toISOString().slice(0, 10),
      };
      gravarJson(ARQ_PRODUTOS, catalogo);
      return responderJson(res, { chave, ...catalogo[chave] });
    }

    if (rota.startsWith('/api/produtos/') && req.method === 'DELETE') {
      const chave = decodeURIComponent(rota.slice('/api/produtos/'.length));
      const catalogo = lerJson(ARQ_PRODUTOS, {});
      if (!catalogo[chave]) return responderJson(res, { erro: 'produto não encontrado' }, 404);
      delete catalogo[chave];
      gravarJson(ARQ_PRODUTOS, catalogo);
      return responderJson(res, { ok: true });
    }

    if (rota.startsWith('/api/')) {
      return responderJson(res, { erro: 'rota não encontrada' }, 404);
    }

    // ---- estáticos ----
    const nome = rota === '/' ? 'index.html' : rota.slice(1);
    const arquivo = path.join(AQUI, nome);
    // não deixa sair da pasta do painel
    if (!arquivo.startsWith(AQUI) || !existe(arquivo)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('não encontrado');
    }
    res.writeHead(200, {
      'Content-Type': TIPOS[path.extname(arquivo)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    return res.end(fs.readFileSync(arquivo));
  } catch (erro) {
    return responderJson(res, { erro: erro.message }, 500);
  }
});

servidor.on('error', (erro) => {
  if (erro.code === 'EADDRINUSE') {
    console.error(`\nA porta ${PORTA} já está ocupada.`);
    console.error('Feche o que está usando ela, ou rode com outra porta:');
    console.error(`  PORTA_PAINEL=5174 npm run painel\n`);
    process.exit(1);
  }
  throw erro;
});

servidor.listen(PORTA, () => {
  console.log('\n  Painel do Crescendo na Obra');
  console.log(`  http://localhost:${PORTA}`);
  console.log('\n  Lê o estado direto dos arquivos a cada carregamento.');
  console.log('  Ctrl+C para encerrar.\n');
});
