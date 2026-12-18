-- Wiki keys now wrap to devices (see the e2ee_devices migration), so the
-- per-user public key and its setup function have no callers. There are no
-- accounts on the old scheme to keep.
drop function public.publish_user_keys(bytea, bytea, jsonb);
drop table public.user_public_keys;
