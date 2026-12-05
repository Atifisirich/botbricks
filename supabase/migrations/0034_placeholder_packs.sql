-- PLACEHOLDER packs so WhatsApp and AI Workflows can be bought (an entitlement comes from a pack). NOT decided prices:
-- the owner sets real prices in Admin -> Packs and prices. Same shape as 0031's gbp_starter.
insert into packs(product_id,slug,name,price_paise,max_active_agents,max_users,max_concurrent,bundled_units,is_custom)
select id,'whatsapp_starter','WhatsApp Starter (placeholder price)',1200000,3,5,5,500,false from products where slug='whatsapp'
on conflict (product_id, slug) do nothing;
insert into packs(product_id,slug,name,price_paise,max_active_agents,max_users,max_concurrent,bundled_units,is_custom)
select id,'workflows_starter','Workflows Starter (placeholder price)',600000,0,10,1,1000,false from products where slug='workflows'
on conflict (product_id, slug) do nothing;
