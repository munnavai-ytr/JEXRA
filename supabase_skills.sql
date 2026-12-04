-- JEXRA Skills Table & Row Level Security (private per user, no public access)
-- Paste this entire file into the Supabase SQL Editor and click Run.

create table if not exists public.skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  description text not null default '' check (char_length(description) <= 1000),
  category text not null default 'General',
  target_platform text not null default 'Others',
  polishing_prompt text not null check (char_length(polishing_prompt) between 1 and 3000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);

create index if not exists skills_user_updated_idx
  on public.skills (user_id, updated_at desc);

alter table public.skills enable row level security;

-- Policy 1 (SELECT): A signed-in user can only read Skills that belong to their own user_id.
drop policy if exists "Users can read their own skills" on public.skills;
create policy "Users can read their own skills"
  on public.skills
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Policy 2 (INSERT): A signed-in user can only insert new Skills under their own user_id.
drop policy if exists "Users can insert their own skills" on public.skills;
create policy "Users can insert their own skills"
  on public.skills
  for insert
  to authenticated
  with check (auth.uid() = user_id);

-- Policy 3 (UPDATE): A signed-in user can only update their own existing Skills and cannot reassign ownership to another user.
drop policy if exists "Users can update their own skills" on public.skills;
create policy "Users can update their own skills"
  on public.skills
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Policy 4 (DELETE): A signed-in user can only delete Skills that belong to their own user_id.
drop policy if exists "Users can delete their own skills" on public.skills;
create policy "Users can delete their own skills"
  on public.skills
  for delete
  to authenticated
  using (auth.uid() = user_id);
