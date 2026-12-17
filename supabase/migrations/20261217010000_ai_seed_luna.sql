-- Free-tier hosted model: OpenAI GPT-5.6 Luna. Prices in USD per million tokens.
insert into public.ai_models (id, provider, upstream_model, tier, input_usd_per_mtok, output_usd_per_mtok)
values ('gpt-5.6-luna', 'openai', 'gpt-5.6-luna', 'free', 0.20, 1.20);
