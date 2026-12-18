-- Removing a member, with a key rotation in the same transaction.
--
-- The owner's device makes a new wiki key, wraps it to every live device of
-- the remaining members and seals the previous key under it.
-- `remove_wiki_member` deletes the member, their wraps and any open invite
-- for them, then stores the rotation (`rotate_wiki_key`), so the removed
-- member never receives a key for later changes.

create function public.remove_wiki_member(
  p_wiki_id uuid,
  p_user_id uuid,
  p_key_version int,
  p_last_sync_id bigint,
  p_device_ids uuid[],
  p_wrapped_keys bytea[],
  p_prev_key_sealed bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.wiki_role(p_wiki_id) is distinct from 'owner' then
    raise exception 'only owners can remove members' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'the owner cannot be removed' using errcode = '22023';
  end if;
  if not public.wiki_owner_entitled(p_wiki_id) then
    raise exception 'sharing requires a paid subscription' using errcode = 'PT402';
  end if;
  delete from public.wiki_members m where m.wiki_id = p_wiki_id and m.user_id = p_user_id;
  if not found then
    raise exception 'not a member of this wiki' using errcode = '22023';
  end if;
  delete from public.wiki_device_keys k
    where k.wiki_id = p_wiki_id
      and k.device_id in (select d.id from public.devices d where d.user_id = p_user_id);
  delete from public.wiki_invites i where i.wiki_id = p_wiki_id and i.accepted_by = p_user_id;
  -- Checks that the new key covers exactly the remaining live devices.
  perform public.rotate_wiki_key(p_wiki_id, p_key_version, p_last_sync_id, p_device_ids, p_wrapped_keys, p_prev_key_sealed);
end;
$$;

revoke execute on function public.remove_wiki_member from public, anon;
grant execute on function public.remove_wiki_member to authenticated;
