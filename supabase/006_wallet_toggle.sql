alter table households add column use_wallet boolean not null default true;
grant update (use_wallet) on households to authenticated;
