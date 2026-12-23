BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalog_reader') THEN
    CREATE ROLE catalog_reader
      LOGIN
      PASSWORD 'catalog_reader_password'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalog_writer') THEN
    CREATE ROLE catalog_writer
      LOGIN
      PASSWORD 'catalog_writer_password'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT;
  END IF;
END
$roles$;

GRANT CONNECT ON DATABASE ai_agents_openrouter TO catalog_reader, catalog_writer;
GRANT USAGE ON SCHEMA public TO catalog_reader, catalog_writer;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

ALTER ROLE catalog_reader IN DATABASE ai_agents_openrouter SET statement_timeout = '3s';
ALTER ROLE catalog_reader IN DATABASE ai_agents_openrouter SET default_transaction_read_only = on;
ALTER ROLE catalog_writer IN DATABASE ai_agents_openrouter SET statement_timeout = '3s';

CREATE TABLE IF NOT EXISTS products (
  id text PRIMARY KEY CHECK (id ~ '^product-[a-z0-9]+(?:-[a-z0-9]+)*$'),
  tenant_id text NOT NULL CHECK (tenant_id ~ '^tenant-[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 2000),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 100),
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  embedding vector(1536),
  embedding_model text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT products_embedding_space_check CHECK (
    (embedding IS NULL AND embedding_model IS NULL)
    OR
    (embedding IS NOT NULL AND embedding_model IS NOT NULL
      AND embedding_model IN (
        'lesson-13-openrouter-offline-embedding-v1',
        'openai/text-embedding-3-small',
        'lesson-13-legacy-embedding-unknown'
      ))
  )
);

-- Existing vectors came from either an educational fixture or the live model,
-- so their actual embedding space cannot be established. Preserve their
-- vectors, but classify all pre-migration rows as unknown before reseeding.
DO $embedding_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'products'::regclass
      AND conname = 'products_embedding_space_check'
  ) THEN
    ALTER TABLE products DROP CONSTRAINT IF EXISTS products_check;
    ALTER TABLE products DROP CONSTRAINT IF EXISTS products_embedding_model_check;

    UPDATE products
    SET embedding_model = 'lesson-13-legacy-embedding-unknown'
    WHERE embedding IS NOT NULL;

    ALTER TABLE products
      ADD CONSTRAINT products_embedding_space_check CHECK (
        (embedding IS NULL AND embedding_model IS NULL)
        OR
        (embedding IS NOT NULL AND embedding_model IS NOT NULL
          AND embedding_model IN (
            'lesson-13-openrouter-offline-embedding-v1',
            'openai/text-embedding-3-small',
            'lesson-13-legacy-embedding-unknown'
          ))
      );
  END IF;
END
$embedding_constraint$;

CREATE INDEX IF NOT EXISTS products_tenant_category_idx
  ON products (tenant_id, category);

CREATE INDEX IF NOT EXISTS products_tenant_price_idx
  ON products (tenant_id, price_cents);

REVOKE ALL ON TABLE products FROM PUBLIC, catalog_reader, catalog_writer;
GRANT SELECT ON TABLE products TO catalog_reader;
GRANT SELECT ON TABLE products TO catalog_writer;
GRANT UPDATE (stock, updated_at) ON TABLE products TO catalog_writer;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;

COMMIT;
