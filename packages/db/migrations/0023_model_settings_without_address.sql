-- A text model's settings are now only its summary model and judging models. Ollama's address is
-- the instance's OLLAMA_BASE_URL, so an address a workspace saved is dropped with anything else.
UPDATE "provider_configs" SET "settings" = jsonb_strip_nulls(jsonb_build_object('modelId', "settings"->'modelId', 'judgeModelIds', "settings"->'judgeModelIds')) WHERE "family" = 'model';
