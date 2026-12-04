-- Einmal im Supabase "SQL Editor" ausführen (alles markieren, "Run").
-- Legt die Tabelle für dein Studienbuch und den Speicher für PDFs an.
-- Nur du (nach dem Anmelden) kannst deine Daten lesen und ändern.

create table if not exists public.studienbuch (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null,
  data jsonb not null,
  updated bigint not null default 0,
  primary key (user_id, key)
);

alter table public.studienbuch enable row level security;

-- Seit 2026 gibt Supabase neue Tabellen nicht mehr automatisch für die App frei.
-- Ohne diese Zeile kommt beim Sync "permission denied for table studienbuch".
-- Nur angemeldete Nutzer (authenticated) bekommen Zugriff, die Policies unten
-- sorgen dafür, dass jede:r nur die eigenen Zeilen sieht.
grant select, insert, update, delete on table public.studienbuch to authenticated;
revoke all on table public.studienbuch from anon;

drop policy if exists "eigene Daten lesen" on public.studienbuch;
drop policy if exists "eigene Daten anlegen" on public.studienbuch;
drop policy if exists "eigene Daten ändern" on public.studienbuch;
drop policy if exists "eigene Daten löschen" on public.studienbuch;
create policy "eigene Daten lesen" on public.studienbuch for select to authenticated using (auth.uid() = user_id);
create policy "eigene Daten anlegen" on public.studienbuch for insert to authenticated with check (auth.uid() = user_id);
create policy "eigene Daten ändern" on public.studienbuch for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "eigene Daten löschen" on public.studienbuch for delete to authenticated using (auth.uid() = user_id);

-- Privater Speicher für Vorlesungs-PDFs (max. 50 MB pro Datei)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pdfs', 'pdfs', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists "eigene PDFs lesen" on storage.objects;
drop policy if exists "eigene PDFs hochladen" on storage.objects;
drop policy if exists "eigene PDFs ändern" on storage.objects;
drop policy if exists "eigene PDFs löschen" on storage.objects;
create policy "eigene PDFs lesen" on storage.objects for select to authenticated using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "eigene PDFs hochladen" on storage.objects for insert to authenticated with check (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "eigene PDFs ändern" on storage.objects for update to authenticated using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "eigene PDFs löschen" on storage.objects for delete to authenticated using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
