-- Phone numbers as part of a pack. Each calling pack includes `included_numbers` landline numbers (1 by default).
-- A tenant can buy extra landlines, and mobile numbers; a mobile number first takes the place of an included
-- landline, so the customer pays only the difference. Prices are yearly add-ons in pack_addons (kind landline/mobile),
-- editable in Admin -> Packs and prices. Starting prices: landline Rs 9,000/yr (Rs 750/mo), mobile Rs 18,000/yr (Rs 1,500/mo);
-- our cost is about Rs 500/mo (landline) and Rs 1,000/mo (mobile) from Vobiz, plus GST.

alter table packs add column if not exists included_numbers int not null default 0 check (included_numbers >= 0);
update packs set included_numbers = 1 where included_numbers = 0 and not is_custom
  and product_id in (select id from products where slug = 'calling');

alter table pack_addons add column if not exists kind text not null default 'agent' check (kind in ('agent', 'landline', 'mobile'));

alter table tenant_subscriptions
  add column if not exists extra_landlines int not null default 0 check (extra_landlines >= 0),
  add column if not exists mobile_numbers int not null default 0 check (mobile_numbers >= 0),
  add column if not exists pending_extra_landlines int,
  add column if not exists pending_mobile_numbers int;

alter table payments
  add column if not exists extra_landlines int not null default 0,
  add column if not exists mobile_numbers int not null default 0;

alter table entitlements
  add column if not exists max_landlines int not null default 0,
  add column if not exists max_mobiles int not null default 0;

alter table phone_numbers add column if not exists number_type text not null default 'landline' check (number_type in ('landline', 'mobile'));

insert into pack_addons(product_id, name, extra_agents, price_paise, kind)
select id, 'Extra landline number', 1, 900000, 'landline' from products where slug = 'calling'
  and not exists (select 1 from pack_addons a where a.product_id = products.id and a.kind = 'landline');
insert into pack_addons(product_id, name, extra_agents, price_paise, kind)
select id, 'Mobile number', 1, 1800000, 'mobile' from products where slug = 'calling'
  and not exists (select 1 from pack_addons a where a.product_id = products.id and a.kind = 'mobile');

-- Existing calling entitlements get the included landline now rather than at their next sync.
update entitlements e set max_landlines = k.included_numbers
  from tenant_subscriptions s join packs k on k.id = s.pack_id
 where s.id = e.subscription_id and e.max_landlines = 0 and e.max_mobiles = 0;
