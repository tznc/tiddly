-- Linking a new device by approval from a device already linked.
--
-- The new device posts its public keys with `request_mac` = HMAC(code,
-- request), where the code is shown only on its screen. The user types the
-- code into a linked device, which checks the MAC (so the server cannot swap
-- the keys), certifies and registers the new device, wraps the wiki keys for
-- it, and answers with the identity key sealed to it and `response_mac`
-- under the same code. The server never sees the code. Requests expire after
-- ten minutes.

create table public.device_link_requests (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  x25519 bytea not null check (octet_length(x25519) = 32),
  kem bytea not null check (octet_length(kem) = 1184),
  signing bytea not null check (octet_length(signing) = 32),
  request_mac bytea not null check (octet_length(request_mac) = 32),
  response bytea check (octet_length(response) <= 4096),
  response_mac bytea check (octet_length(response_mac) = 32),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes'
);

create index device_link_requests_user_idx on public.device_link_requests (user_id);

alter table public.device_link_requests enable row level security;
revoke insert, update, delete on public.device_link_requests from anon, authenticated;

create policy "users read their own live link requests" on public.device_link_requests
  for select to authenticated using (user_id = auth.uid() and expires_at > now());

create function public.request_device_link(
  p_id uuid,
  p_x25519 bytea,
  p_kem bytea,
  p_signing bytea,
  p_request_mac bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from public.device_link_requests r where r.user_id = auth.uid() and r.expires_at <= now();
  insert into public.device_link_requests (id, user_id, x25519, kem, signing, request_mac)
    values (p_id, auth.uid(), p_x25519, p_kem, p_signing, p_request_mac);
end;
$$;

create function public.answer_device_link(p_id uuid, p_response bytea, p_response_mac bytea)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.device_link_requests r
    set response = p_response, response_mac = p_response_mac
    where r.id = p_id and r.user_id = auth.uid() and r.expires_at > now() and r.response is null;
  if not found then
    raise exception 'no open link request with this id' using errcode = '42501';
  end if;
end;
$$;

create function public.delete_device_link(p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.device_link_requests r where r.id = p_id and r.user_id = auth.uid()
$$;

revoke execute on function public.request_device_link, public.answer_device_link,
  public.delete_device_link from public, anon;
grant execute on function public.request_device_link, public.answer_device_link,
  public.delete_device_link to authenticated;
