-- Hub read access for the Special Minds Community. NOT a migration: `npm run db:migrate`
-- never runs it. Run it once by hand in the community's own database (Neon: SQL Editor,
-- or psql with the owner's connection string), after replacing the password below with
-- a fresh long random one. Nothing in the community's code changes.
--
-- The Hub gets one login that can read ONLY this view. The view runs with its owner's
-- rights, so the login needs no access to the community's tables, and can't write anything.
--
-- What the view shows, and what it leaves out:
--   member  one row per person, as "Member <number>": the kind (specialist, parent, team,
--           guest), status, staff role and join date. No name, email, phone, city, bio,
--           skills, languages, availability or anything else from the profile.
--   post    one row per top-level post in a channel, as "Topic <number>", "Opportunity
--           <number>" and so on, with its channel, status and counts. No title and no
--           body: the community is members-only, with private channels, anonymous posts
--           and case talk, and titles are written by members, so they stay here.
--           Direct messages, replies and comments are not in the view at all.
-- Same shape as the other apps (id, app_slug, kind, title, subtitle, status, amount,
-- currency, office, owner, source, data, created_at, updated_at).
--
-- While the view exists, a migration that changes the type of a column it reads, or
-- drops one, will stop with an error: drop the view first, then run this file again.

create schema if not exists hub;

create or replace view hub.records as
select
  'member-' || m.id                                   as id,
  'community'                                         as app_slug,
  'member'                                            as kind,
  'Member ' || m.id                                   as title, -- never full_name or display_name
  m.kind                                              as subtitle,
  m.status                                            as status,
  null::numeric                                       as amount,
  null::text                                          as currency,
  null::text                                          as office,
  null::text                                          as owner,
  null::text                                          as source,
  jsonb_build_object(
    'member_kind', m.kind,
    'staff_role', m.staff_role,
    'verified', m.verified_at is not null,
    'profile_done', m.profile_done,
    'spaces', (select count(*) from public.space_members sm where sm.member_id = m.id),
    'joined_at', m.joined_at
  )                                                   as data,
  m.created_at                                        as created_at,
  greatest(m.created_at, m.joined_at, m.verified_at)  as updated_at -- members has no updated_at
from public.members m
where m.status <> 'deleted'

union all

select
  'post-' || p.id                                     as id,
  'community'                                         as app_slug,
  'post'                                              as kind,
  initcap(p.kind) || ' ' || p.id                      as title, -- never p.title or p.body
  sp.name || ' · ' || c.name                          as subtitle, -- space and channel, both named by staff
  p.status                                            as status,
  null::numeric                                       as amount,
  null::text                                          as currency,
  sp.country                                          as office, -- the space's country (AE, KW…)
  case when a.staff_role is not null and not p.anonymous and a.status <> 'deleted' then a.full_name end as owner, -- staff only
  c.type                                              as source, -- chat, announcement, forum, opportunities, feed, events, library
  jsonb_build_object(
    'post_kind', p.kind,
    'channel_type', c.type,
    'space', sp.slug,
    'audience', sp.audience,
    'by_staff', a.staff_role is not null,
    'anonymous', p.anonymous,
    'pinned', p.pinned_at is not null,
    'flagged', p.flagged is not null,
    'replies', p.reply_count,
    'reactions', (select count(*) from public.reactions r where r.post_id = p.id),
    'seen_by', (select count(*) from public.post_views v where v.post_id = p.id),
    'open_reports', (select count(*) from public.reports rp where rp.post_id = p.id and rp.status = 'open'),
    'interested', case when p.kind = 'opportunity' then (select count(*) from public.responses rs where rs.post_id = p.id and rs.answer = 'interested') end,
    'going', case when p.kind = 'event' then (select count(*) from public.rsvps rv where rv.post_id = p.id and rv.answer = 'going') end,
    'last_reply_at', p.last_reply_at
  )                                                   as data,
  p.created_at                                        as created_at,
  p.updated_at                                        as updated_at
from public.posts p
join public.channels c on c.id = p.channel_id         -- channel posts only: direct messages have no channel
join public.spaces sp on sp.id = c.space_id
join public.members a on a.id = p.author_id
where p.parent_id is null and p.kind <> 'system';

create role hub_reader login password 'replace-with-a-long-random-password';
grant usage on schema hub to hub_reader;
grant select on hub.records to hub_reader;
alter role hub_reader set statement_timeout = '5s';
alter role hub_reader set default_transaction_read_only = on;

-- Then in the Hub, the address is Neon's POOLED connection string (the host with "-pooler"
-- in it), with the user changed to hub_reader and its password:
--   HUB_APPDB_COMMUNITY=postgres://hub_reader:<password>@<project>-pooler.<region>.aws.neon.tech/<database>?sslmode=require
--
-- To take access away again (as the database's owner):
--   revoke select on hub.records from hub_reader;
--   revoke usage on schema hub from hub_reader;
--   drop role hub_reader;
--   drop view hub.records;   -- and `drop schema hub;` if nothing else uses it
