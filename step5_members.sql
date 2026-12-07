-- =====================================================================
-- STEP 5: Members — database additions
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
--   1. Automatic member numbers: M-00001, M-00002, ...
--   2. Every new member automatically gets a QR code for the door
--   3. Staff can replace a lost or shared QR code
--   4. A private storage place for member photos
-- Safe to run again if something goes wrong part-way.
-- =====================================================================

-- 1. Member numbers -----------------------------------------------------
create sequence if not exists member_no_seq start 1;
grant usage, select on sequence member_no_seq to authenticated;
alter table members
  alter column member_no set default 'M-' || lpad(nextval('member_no_seq')::text, 5, '0');

-- 2. A QR code for every new member --------------------------------------
--    Code = member number + 8 random characters, e.g. GYM-M-00012-7F3A9C1B.
--    The random part means a code can't be guessed from the member number.
create or replace function new_qr_code(p_member_no text) returns text
language sql volatile set search_path = public as $$
  select 'GYM-' || p_member_no || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 8))
$$;

create or replace function give_member_qr() returns trigger
language plpgsql set search_path = public as $$
begin
  insert into access_credentials (member_id, kind, code)
  values (new.id, 'qr', new_qr_code(new.member_no));
  return new;
end $$;

drop trigger if exists members_give_qr on members;
create trigger members_give_qr
  after insert on members
  for each row execute function give_member_qr();

-- A member's door passes are deleted with the member (packages, payments and
-- visits are NOT: a member with history can't be deleted, so history is kept).
alter table access_credentials drop constraint if exists access_credentials_member_id_fkey;
alter table access_credentials add constraint access_credentials_member_id_fkey
  foreign key (member_id) references members(id) on delete cascade;

-- 3. Replace a lost/shared QR code: the old one stops working at once ----
create or replace function replace_member_qr(p_member_id uuid) returns text
language plpgsql set search_path = public as $$
declare v_no text; v_code text;
begin
  if not is_desk() then
    raise exception 'Your role isn''t allowed to do this.' using errcode = '42501';
  end if;
  select member_no into v_no from members where id = p_member_id;
  if v_no is null then raise exception 'Member not found.'; end if;
  update access_credentials set active = false
   where member_id = p_member_id and kind = 'qr' and active;
  v_code := new_qr_code(v_no);
  insert into access_credentials (member_id, kind, code) values (p_member_id, 'qr', v_code);
  insert into audit_log (staff_id, action, table_name, record_id, details)
  values (my_staff_id(), 'qr.replace', 'members', p_member_id, json_build_object('new_code_ends', right(v_code, 4)));
  return v_code;
end $$;

-- 4. Member photos: a private folder (max 1 MB each, JPEG/PNG/WebP) -------
--    Only logged-in gym staff, and the member themself, can view a photo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('member-photos', 'member-photos', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "member photos: team or own" on storage.objects;
drop policy if exists "member photos: desk uploads" on storage.objects;
drop policy if exists "member photos: desk replaces" on storage.objects;
drop policy if exists "member photos: admin deletes" on storage.objects;

create policy "member photos: team or own" on storage.objects for select to authenticated
  using (bucket_id = 'member-photos' and (public.is_team() or name = public.my_member_id()::text || '.jpg'));
create policy "member photos: desk uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'member-photos' and public.is_desk());
create policy "member photos: desk replaces" on storage.objects for update to authenticated
  using (bucket_id = 'member-photos' and public.is_desk())
  with check (bucket_id = 'member-photos' and public.is_desk());
create policy "member photos: admin deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'member-photos' and public.is_admin());

-- Check: should show  true  |  1  |  true
select
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'members' and column_name = 'member_no') like '%member_no_seq%' as member_numbers,
  (select count(*) from storage.buckets where id = 'member-photos')                                   as photo_folder,
  exists (select 1 from pg_trigger where tgname = 'members_give_qr')                                  as qr_trigger;
