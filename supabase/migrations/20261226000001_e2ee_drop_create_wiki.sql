-- Wikis are created with `create_device_wiki`, their key wrapped to each of
-- the owner's devices. The per-user `create_wiki` has no callers left.
drop function public.create_wiki(bytea);
