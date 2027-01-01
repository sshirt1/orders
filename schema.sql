-- The database tables and access rules behind this app (already applied as migration "orders_app_tables").
create schema if not exists ord_private;
revoke all on schema ord_private from public, anon;
grant usage on schema ord_private to authenticated;

create table public.ord_households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Home',
  inbox text, -- the address orders are forwarded to
  created_at timestamptz not null default now()
);
create table public.ord_members (
  household_id uuid not null references public.ord_households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '',
  emails text[] not null default '{}',
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (user_id)
);
create index ord_members_household on public.ord_members(household_id);
create table public.ord_invites (
  code text primary key,
  household_id uuid not null references public.ord_households(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days'
);
create index ord_invites_household on public.ord_invites(household_id);

create table public.ord_orders (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.ord_households(id) on delete cascade,
  store text not null,
  order_number text,
  purchase_date date,
  total numeric(10,2),
  payments jsonb not null default '[]',
  charges jsonb not null default '[]',
  mismatch_note text,
  title text not null default '',
  items text not null default '',
  seller text,
  buyer text,
  ship_by date,
  flag text check (flag in ('issue','refund','canceled')),
  refund_amount numeric(10,2),
  return_by date,
  notes text not null default '',
  todo text[] not null default '{}',
  source text not null default 'manual',
  completed_at date, -- set only by a person, after everything checks out
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, household_id)
);
create unique index ord_orders_number on public.ord_orders(household_id, lower(store), order_number) where order_number is not null;

create table public.ord_packages (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.ord_households(id) on delete cascade,
  order_id uuid,
  label text not null default '',
  carrier text,
  tracking text,
  est_from date,
  est_to date,
  track_date date,
  track_deadline boolean not null default false,
  status text not null default 'ordered' check (status in ('ordered','shipped','out','delivered')),
  last_event text,
  last_event_at text,
  received_at date,
  track_skip boolean not null default false, -- chose not to add a tracking number
  checked_at timestamptz, -- last SpeedX lookup
  mail_id text, -- the email an unmatched package came from
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (order_id, household_id) references public.ord_orders(id, household_id) on delete cascade
);
create index ord_packages_order on public.ord_packages(order_id, household_id);
create unique index ord_packages_tracking on public.ord_packages(household_id, tracking) where tracking is not null;

create table public.ord_unread (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.ord_households(id) on delete cascade,
  reason text not null default '',
  body text not null,
  mail_id text, -- the email it came from
  created_at timestamptz not null default now()
);
create index ord_unread_household on public.ord_unread(household_id);

create function ord_private.my_household() returns uuid
language sql stable security definer set search_path = '' as
$$ select household_id from public.ord_members where user_id = (select auth.uid()) $$;
create function ord_private.am_owner() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists(select 1 from public.ord_members where user_id = (select auth.uid()) and role = 'owner') $$;
revoke all on function ord_private.my_household(), ord_private.am_owner() from public, anon;
grant execute on function ord_private.my_household(), ord_private.am_owner() to authenticated;

create function ord_private.touch() returns trigger language plpgsql set search_path = '' as
$$ begin new.updated_at = now(); return new; end $$;
create trigger ord_orders_touch before update on public.ord_orders for each row execute function ord_private.touch();
create trigger ord_packages_touch before update on public.ord_packages for each row execute function ord_private.touch();

create function ord_private.join_with(p_code text, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare h uuid;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if exists(select 1 from public.ord_members where user_id = auth.uid()) then raise exception 'You are already in a household'; end if;
  delete from public.ord_invites where code = upper(regexp_replace(coalesce(p_code,''), '[^A-Za-z0-9]', '', 'g')) and expires_at > now() returning household_id into h;
  if h is null then raise exception 'That code is not valid or has expired'; end if;
  insert into public.ord_members(household_id, user_id, name, emails)
    values (h, auth.uid(), left(trim(coalesce(p_name,'')),40), array[lower(auth.jwt()->>'email')]);
  return h;
end $$;
revoke all on function ord_private.join_with(text,text) from public, anon;
grant execute on function ord_private.join_with(text,text) to authenticated;
create function public.ord_join(p_code text, p_name text) returns uuid
language sql security invoker set search_path = '' as $$ select ord_private.join_with(p_code, p_name) $$;
revoke all on function public.ord_join(text,text) from public, anon;
grant execute on function public.ord_join(text,text) to authenticated;

alter table public.ord_households enable row level security;
alter table public.ord_members enable row level security;
alter table public.ord_invites enable row level security;
alter table public.ord_orders enable row level security;
alter table public.ord_packages enable row level security;
alter table public.ord_unread enable row level security;

revoke all on public.ord_households, public.ord_members, public.ord_invites, public.ord_orders, public.ord_packages, public.ord_unread from anon, authenticated;
grant select on public.ord_households, public.ord_members to authenticated;
grant update (name, emails) on public.ord_members to authenticated;
grant delete on public.ord_members to authenticated;
grant select, insert, delete on public.ord_invites to authenticated;
grant select, insert, update, delete on public.ord_orders, public.ord_packages, public.ord_unread to authenticated;

create policy "my household" on public.ord_households for select to authenticated using (id = (select ord_private.my_household()));
create policy "see members" on public.ord_members for select to authenticated using (household_id = (select ord_private.my_household()));
create policy "edit myself" on public.ord_members for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner removes members" on public.ord_members for delete to authenticated using (household_id = (select ord_private.my_household()) and (select ord_private.am_owner()) and role <> 'owner');
create policy "owner invites" on public.ord_invites for all to authenticated
  using (household_id = (select ord_private.my_household()) and (select ord_private.am_owner()))
  with check (household_id = (select ord_private.my_household()) and (select ord_private.am_owner()));
create policy "household orders" on public.ord_orders for all to authenticated
  using (household_id = (select ord_private.my_household())) with check (household_id = (select ord_private.my_household()));
create policy "household packages" on public.ord_packages for all to authenticated
  using (household_id = (select ord_private.my_household())) with check (household_id = (select ord_private.my_household()));
create policy "household unread" on public.ord_unread for all to authenticated
  using (household_id = (select ord_private.my_household())) with check (household_id = (select ord_private.my_household()));

-- one line per email received, written only by the orders-inbox function
create table public.ord_mail (
  id text primary key,
  household_id uuid not null references public.ord_households(id) on delete cascade,
  sender text not null default '',
  subject text not null default '',
  result text not null default 'working',
  detail text not null default '',
  order_id uuid references public.ord_orders(id) on delete set null,
  created_at timestamptz not null default now()
);
create index ord_mail_household on public.ord_mail(household_id, created_at desc);
create index ord_mail_order on public.ord_mail(order_id);
alter table public.ord_mail enable row level security;
revoke all on public.ord_mail from anon, authenticated;
grant select on public.ord_mail to authenticated;
create policy "household mail" on public.ord_mail for select to authenticated using (household_id = (select ord_private.my_household()));

-- devices that asked for notifications, and keys only the server can read
create table public.ord_push (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.ord_members(user_id) on delete cascade,
  household_id uuid not null references public.ord_households(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  wants text[] not null default '{delivered,problem}',
  created_at timestamptz not null default now()
);
create index ord_push_household on public.ord_push(household_id);
create index ord_push_user on public.ord_push(user_id);
alter table public.ord_push enable row level security;
revoke all on public.ord_push from anon, authenticated;
grant select, insert, update, delete on public.ord_push to authenticated;
grant select, delete on public.ord_push to service_role;
create policy "my devices" on public.ord_push for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and household_id = (select ord_private.my_household()));
create table public.ord_keys (name text primary key, value jsonb not null);
alter table public.ord_keys enable row level security;
revoke all on public.ord_keys from anon, authenticated;
grant select, insert on public.ord_keys to service_role;
insert into public.ord_keys values ('cron', jsonb_build_object('token', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')));
-- with pg_cron and pg_net: call orders-track every two hours in the daytime with the header x-cron set to that token

-- what the orders-inbox function may do; it runs as service_role
grant select on public.ord_members, public.ord_households to service_role;
grant select, insert, update, delete on public.ord_orders, public.ord_mail to service_role;
grant select, insert, update, delete on public.ord_packages to service_role;
grant select, insert, delete on public.ord_unread to service_role;
