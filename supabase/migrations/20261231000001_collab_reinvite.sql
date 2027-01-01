-- A member cannot be invited again, and removing a member deletes every
-- invite for them, so no leftover invite lets them back in. Signatures and
-- grants are unchanged.

create or replace function public.invite_wiki_member(p_wiki_id uuid, p_email text, p_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_id uuid;
begin
  if public.wiki_role(p_wiki_id) is distinct from 'owner' then
    raise exception 'only owners can invite' using errcode = '42501';
  end if;
  if not public.wiki_owner_entitled(p_wiki_id) then
    raise exception 'sharing requires a paid subscription' using errcode = 'PT402';
  end if;
  if p_role is null or p_role not in ('editor', 'viewer') then
    raise exception 'role must be editor or viewer' using errcode = '22023';
  end if;
  if v_email = public.my_confirmed_email() then
    raise exception 'you cannot invite yourself' using errcode = '22023';
  end if;

  -- Row lock: serializes invites per wiki, so the limit holds under races.
  perform 1 from public.wikis w where w.id = p_wiki_id for update;
  if exists (
    select 1 from public.wiki_members m
    join auth.users u on u.id = m.user_id
    where m.wiki_id = p_wiki_id and lower(u.email) = v_email
  ) then
    raise exception 'this person is already a member; to change their role, remove them and invite them again'
      using errcode = '22023';
  end if;
  if (select count(*) from public.wiki_members m
        where m.wiki_id = p_wiki_id and m.role <> 'owner')
     + (select count(*) from public.wiki_invites i where i.wiki_id = p_wiki_id)
     >= public.wiki_member_limit() then
    raise exception 'this wiki has reached its member limit' using errcode = 'PT403';
  end if;

  insert into public.wiki_invites (wiki_id, invited_by, email, role)
    values (p_wiki_id, auth.uid(), v_email, p_role)
    returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.remove_wiki_member(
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
  delete from public.wiki_invites i
    where i.wiki_id = p_wiki_id
      and (i.accepted_by = p_user_id
        or i.email = (select lower(u.email) from auth.users u where u.id = p_user_id));
  -- Checks that the new key covers exactly the remaining live devices.
  perform public.rotate_wiki_key(p_wiki_id, p_key_version, p_last_sync_id, p_device_ids, p_wrapped_keys, p_prev_key_sealed);
end;
$$;
