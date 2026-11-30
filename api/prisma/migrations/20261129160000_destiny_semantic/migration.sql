BEGIN;
ALTER TABLE destiny_answers ADD COLUMN "submittedAt" timestamptz;
UPDATE destiny_answers SET "submittedAt" = day::timestamp AT TIME ZONE 'UTC';
ALTER TABLE destiny_answers ALTER COLUMN "submittedAt" SET DEFAULT now(), ALTER COLUMN "submittedAt" SET NOT NULL;
ALTER TABLE destiny_encounters ADD COLUMN similarity double precision;
ALTER TABLE destiny_settings ADD COLUMN semantic boolean NOT NULL DEFAULT true,
 ADD COLUMN thresholds double precision[] NOT NULL DEFAULT ARRAY[0.90,0.84,0.75,0.71],
 ADD COLUMN minutes integer[] NOT NULL DEFAULT ARRAY[30,360,1440],
 ADD COLUMN budget integer NOT NULL DEFAULT 100;
CREATE TABLE destiny_embeddings (
 answer_id uuid PRIMARY KEY REFERENCES destiny_answers(id) ON DELETE CASCADE,
 model text NOT NULL, version text NOT NULL, digest text NOT NULL, status text NOT NULL DEFAULT 'pending',
 attempts integer NOT NULL DEFAULT 0, due timestamptz NOT NULL DEFAULT now(), embedding real[],
 CHECK (embedding IS NULL OR cardinality(embedding)=1024)
);
CREATE INDEX destiny_embedding_jobs ON destiny_embeddings(status,due);
CREATE INDEX destiny_open_answers ON destiny_answers(day,"questionSlot","expiresAt") WHERE "encounterId" IS NULL AND "hiddenAt" IS NULL;
CREATE TABLE destiny_ai_usage(day date PRIMARY KEY, inputs integer NOT NULL, failures integer NOT NULL DEFAULT 0);
ALTER TABLE destiny_embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE destiny_ai_usage ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE ns text; BEGIN
 IF EXISTS (SELECT FROM pg_available_extensions WHERE name='vector') THEN
  BEGIN
   CREATE EXTENSION IF NOT EXISTS vector;
   EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'Using application cosine comparison';
  END;
 END IF;
 SELECT n.nspname INTO ns FROM pg_extension x JOIN pg_namespace n ON n.oid=x.extnamespace WHERE x.extname='vector';
 IF ns IS NOT NULL THEN
  EXECUTE format('ALTER TABLE destiny_embeddings ADD COLUMN dense %I.vector(1024) GENERATED ALWAYS AS (embedding::%I.vector(1024)) STORED', ns, ns);
  EXECUTE format('CREATE FUNCTION destiny_vector_score(destiny_embeddings,destiny_embeddings) RETURNS float8 LANGUAGE sql STABLE STRICT AS %L',
    format('SELECT 1-(($1).dense OPERATOR(%I.<=>) ($2).dense)',ns));
 END IF;
END $$;
COMMIT;
