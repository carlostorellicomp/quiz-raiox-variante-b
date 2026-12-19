CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT, nome TEXT, email TEXT, tel TEXT,
  perfil TEXT, reserva INTEGER, ajustado INTEGER, nota INTEGER, investido TEXT, status TEXT,
  origem TEXT, campanha TEXT, anuncio TEXT, variante TEXT, enviado TEXT, pedido TEXT, link TEXT, funil TEXT
);
CREATE INDEX IF NOT EXISTS leads_email ON leads(email);
CREATE INDEX IF NOT EXISTS leads_pedido ON leads(pedido);
