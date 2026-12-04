// Site falso de um fornecedor (porta 4020) para testar a leitura de sites sem internet:
// início com menu, rodapé, cookies, JSON-LD da empresa e link para PDF; página de produtos com tabela;
// página de produto com JSON-LD (loja virtual); contato com CNPJ, telefone, WhatsApp e e-mail; página em latin1;
// redirecionamento; páginas que NÃO devem ser lidas (blog, login, política); site "vazio" montado por JavaScript.
// Responde compactado (gzip) quando o pedido aceita, como a maioria dos sites.
const http = require('http');
const zlib = require('zlib');
const PORTA = parseInt(process.env.PORTA_SITE || '4020', 10);
const acessos = [];

function pagina(titulo, corpo, extraHead) {
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>' + titulo + '</title>' +
    '<meta name="viewport" content="width=device-width"><style>body{font-family:sans-serif}</style>' +
    '<script>window.rastreio = { id: "UA-1" };</script>' + (extraHead || '') + '</head><body>' +
    '<header><nav><a href="/">Início</a> <a href="/produtos">Produtos</a> <a href="/sobre">Sobre nós</a> <a href="/contato">Fale conosco</a>' +
    ' <a href="/blog">Blog</a> <a href="/login">Área do cliente</a> <a href="https://www.instagram.com/solaris">Instagram</a></nav></header>' +
    '<main>' + corpo + '</main>' +
    '<footer><p>© 2026 Solaris Cabos. Todos os direitos reservados.</p><p>Usamos cookies para melhorar a sua experiência.</p>' +
    '<a href="/politica-de-privacidade">Política de privacidade</a> <a href="https://wa.me/5511912345678">WhatsApp</a></footer></body></html>';
}

const ORG = '<script type="application/ld+json">' + JSON.stringify({
  '@context': 'https://schema.org', '@type': 'Organization', name: 'Solaris Cabos Elétricos Ltda',
  telephone: '(11) 4002-8922', email: 'vendas@solariscabos.com.br',
  address: { '@type': 'PostalAddress', streetAddress: 'Rua das Indústrias, 100', addressLocality: 'Guarulhos', addressRegion: 'SP', postalCode: '07000-000' }
}) + '</script><meta property="og:site_name" content="Solaris Cabos">' +
  '<meta name="description" content="Fabricante de cabos fotovoltaicos e fios elétricos em Guarulhos/SP.">';

const PAGINAS = {
  '/': pagina('Início | Solaris Cabos &#8212; Fios e cabos para energia solar',
    '<h1>Cabos para energia solar e baixa tens&atilde;o</h1>' +
    '<p>Há 20 anos fabricando cabos com qualidade certificada pelo INMETRO, para instaladores, integradores e distribuidores.</p>' +
    '<p>Linha completa de cabos fotovoltaicos, cabos flexíveis 750 V e cabos de potência 0,6/1 kV, com entrega para todo o Brasil.</p>' +
    '<p><a href="/catalogo-solaris-2026.pdf">Baixe o catálogo completo (PDF)</a> · <a href="/linha-antiga">Linha antiga de produtos</a></p>', ORG),
  '/produtos': pagina('Produtos | Solaris Cabos',
    '<h1>Produtos</h1><table><thead><tr><th>Produto</th><th>Código</th><th>Seção</th><th>Tensão</th></tr></thead><tbody>' +
    '<tr><td>Cabo Solar Fotovoltaico 4 mm²</td><td>SOL-4</td><td>4 mm²</td><td>1,8 kV CC</td></tr>' +
    '<tr><td>Cabo Solar Fotovoltaico 6 mm²</td><td>SOL-6</td><td>6 mm²</td><td>1,8 kV CC</td></tr>' +
    '<tr><td>Cabo Flexível 750 V 2,5 mm²</td><td>FLX-25</td><td>2,5 mm²</td><td>450/750 V</td></tr></tbody></table>' +
    '<ul><li><a href="/produtos/cabo-solar-4mm">Ver o Cabo Solar 4 mm²</a></li><li><a href="/produtos/cabo-solar-6mm">Ver o Cabo Solar 6 mm²</a></li></ul>'),
  '/produtos/cabo-solar-4mm': pagina('Cabo Solar 4 mm² Preto | Solaris Cabos',
    '<h1>Cabo Solar Fotovoltaico 4 mm² Preto</h1><p>Cobre estanhado, dupla isolação, para ligação de painéis solares.</p>',
    '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: 'Cabo Solar Fotovoltaico 4 mm² Preto',
      sku: 'SOL-4-PT', brand: { '@type': 'Brand', name: 'Solaris' }, description: 'Cabo de cobre estanhado, 1,8 kV CC, ABNT NBR 16612.',
      offers: { '@type': 'Offer', price: '5.90', priceCurrency: 'BRL' } }) + '</script>'),
  '/produtos/cabo-solar-6mm': pagina('Cabo Solar 6 mm² | Solaris Cabos',
    '<h1>Cabo Solar Fotovoltaico 6 mm²</h1><p>Código SOL-6. Seção de 6 mm², tensão de 1,8 kV em corrente contínua, cobertura resistente a raios UV.</p>'),
  '/contato': pagina('Contato | Solaris Cabos',
    '<h1>Fale conosco</h1><address>Rua das Indústrias, 100 - Guarulhos/SP</address>' +
    '<p>CNPJ: 11.444.777/0001-61</p><p>Telefone: <a href="tel:+551140028922">(11) 4002-8922</a></p>' +
    '<p>E-mail: <a href="mailto:vendas@solariscabos.com.br?subject=Cotação">vendas@solariscabos.com.br</a></p>'),
  '/blog': pagina('Blog', '<p>NAO DEVERIA SER LIDA: notícias do blog.</p>'),
  '/login': pagina('Entrar', '<p>NAO DEVERIA SER LIDA: área do cliente.</p>'),
  '/politica-de-privacidade': pagina('Privacidade', '<p>NAO DEVERIA SER LIDA: política de privacidade.</p>'),
  '/vazio/': '<!doctype html><html><head><title>Carregando…</title></head><body><div id="app"></div><script src="/app.js"></script></body></html>'
};
// página antiga em latin1 (iso-8859-1), comum em sites de fábricas
const SOBRE = Buffer.from(pagina('Sobre nós | Solaris Cabos',
  '<h1>Quem somos</h1><p>Fundada em 2006, a Solaris é referência em condução elétrica e atende instaladores em todo o Brasil. Produção própria em Guarulhos, São Paulo.</p>')
  .replace('<meta charset="utf-8">', '<meta charset="iso-8859-1">'), 'latin1');

http.createServer(function (req, res) {
  const caminho = req.url.split('?')[0];
  acessos.push(caminho);
  if (caminho === '/__acessos') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(acessos)); }
  if (caminho === '/__limpar') { acessos.length = 0; return res.end('ok'); }
  if (caminho === '/linha-antiga') { res.statusCode = 301; res.setHeader('Location', '/produtos'); return res.end(); }
  let corpo = PAGINAS[caminho];
  let tipo = 'text/html; charset=utf-8';
  if (caminho === '/sobre') { corpo = SOBRE; tipo = 'text/html; charset=iso-8859-1'; }
  if (corpo == null) { res.statusCode = 404; res.setHeader('Content-Type', 'text/html'); return res.end('<h1>Não encontrada</h1>'); }
  res.setHeader('Content-Type', tipo);
  const buf = Buffer.isBuffer(corpo) ? corpo : Buffer.from(corpo, 'utf8');
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(zlib.gzipSync(buf));
  }
  res.end(buf);
}).listen(PORTA, function () { console.log('site falso na porta ' + PORTA); });
