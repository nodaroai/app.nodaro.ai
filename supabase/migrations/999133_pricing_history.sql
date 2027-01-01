-- The original observation remains the first event per step in a rollout.
-- Link subsequent timestamps to it so sign-in and account deletion apply to
-- the whole history, without copying or publishing any account identifiers.
alter table public.pricing_observations add column if not exists observation_id uuid not null default gen_random_uuid();
create unique index if not exists pricing_observation_id on public.pricing_observations(observation_id);

create table if not exists public.pricing_revisits (
  observation_id uuid not null references public.pricing_observations(observation_id) on delete cascade,
  at timestamptz not null,
  subscriber_at_view boolean not null,
  primary key (observation_id, at)
);
alter table public.pricing_revisits enable row level security;
revoke all on public.pricing_revisits from public, anon, authenticated;
grant select, insert on public.pricing_revisits to service_role;

-- Existing clients insert ON CONFLICT DO NOTHING. BEFORE INSERT runs even
-- for a duplicate key. Run after pricing_view_membership (alphabetical).
create or replace function public.record_pricing_revisit() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.pricing_revisits(observation_id, at, subscriber_at_view)
    select o.observation_id, new.at, new.subscriber_at_view
    from public.pricing_observations o
    where o.runtime_env=new.runtime_env and o.revision=new.revision
      and o.participant=new.participant and o.step=new.step
      and o.variant=new.variant and o.user_id is not distinct from new.user_id
      and o.at <> new.at
    on conflict do nothing;
  return new;
end $$;
revoke all on function public.record_pricing_revisit() from public, anon, authenticated;
create or replace trigger record_pricing_revisit before insert on public.pricing_observations
  for each row execute function public.record_pricing_revisit();

create or replace view public.pricing_history with (security_invoker=true) as
  select runtime_env,revision,variant,participant,user_id,step,at,subscriber_at_view from public.pricing_observations
  union all
  select o.runtime_env,o.revision,o.variant,o.participant,o.user_id,o.step,r.at,r.subscriber_at_view
    from public.pricing_observations o join public.pricing_revisits r using(observation_id);
revoke all on public.pricing_history from public, anon, authenticated;
grant select on public.pricing_history to service_role;
