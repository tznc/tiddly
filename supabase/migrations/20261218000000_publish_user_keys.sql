-- Key setup publishes the public key and its passphrase backup in one
-- transaction. As two requests, a failure between them left a public key
-- that could not be replaced and no backup to recover its secret key.
--
-- A retry with the same public key (after a lost response) replaces the
-- backup; a different public key is refused, because wiki keys may already
-- be wrapped to the published one.
create function public.publish_user_keys(
  p_public_key bytea,
  p_ciphertext bytea,
  p_kdf_params jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing bytea;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select k.public_key into v_existing
    from public.user_public_keys k where k.user_id = auth.uid() for update;
  if v_existing is not null and v_existing <> p_public_key then
    raise exception 'keys are already set up for this account' using errcode = '23505';
  end if;
  insert into public.user_key_backups (user_id, ciphertext, kdf_params, updated_at)
    values (auth.uid(), p_ciphertext, p_kdf_params, now())
    on conflict (user_id) do update
      set ciphertext = excluded.ciphertext, kdf_params = excluded.kdf_params,
          updated_at = excluded.updated_at;
  if v_existing is null then
    insert into public.user_public_keys (user_id, public_key)
      values (auth.uid(), p_public_key);
  end if;
end;
$$;

revoke execute on function public.publish_user_keys from public, anon;
grant execute on function public.publish_user_keys to authenticated;
