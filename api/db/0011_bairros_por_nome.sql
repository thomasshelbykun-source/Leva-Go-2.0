-- Um bairro pode ser publicado pelo nome antes de ter um ponto central.
ALTER TABLE bairros ALTER COLUMN lat DROP NOT NULL, ALTER COLUMN lon DROP NOT NULL;
ALTER TABLE bairros ADD CONSTRAINT bairros_ponto_completo CHECK ((lat IS NULL) = (lon IS NULL));
