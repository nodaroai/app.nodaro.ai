-- Keep the old flat id unchanged while earlier servers finish their runs.
INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, category)
VALUES ('still-to-video:minute', 1, true, 'processing')
ON CONFLICT (model_identifier) DO NOTHING;
