-- The words of a text for full-text search. Values such as INV-105,
-- 2026-03-15, 1,250, or AB12-77X (letters and digits joined by - / . or ,
-- with at least one digit) are kept whole and unstemmed, so INV-104 never
-- matches INV-105; the rest of the text is parsed with the english
-- configuration. Questions are parsed with the same function.
CREATE FUNCTION "ai_search_vector"("content" text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT to_tsvector('english'::regconfig, regexp_replace("content", '[[:alnum:]]*[[:digit:]][[:alnum:]]*(?:[-/.,][[:alnum:]]+)+|[[:alnum:]]+(?:[-/.,][[:alnum:]]+)*[-/.,][[:alnum:]]*[[:digit:]][[:alnum:]]*(?:[-/.,][[:alnum:]]+)*', ' ', 'g'))
    || array_to_tsvector(ARRAY(SELECT DISTINCT lower(m[1]) FROM regexp_matches("content", '([[:alnum:]]*[[:digit:]][[:alnum:]]*(?:[-/.,][[:alnum:]]+)+|[[:alnum:]]+(?:[-/.,][[:alnum:]]+)*[-/.,][[:alnum:]]*[[:digit:]][[:alnum:]]*(?:[-/.,][[:alnum:]]+)*)', 'g') AS m))
$$;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (ai_search_vector(content)) STORED NOT NULL;