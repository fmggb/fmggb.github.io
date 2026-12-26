grant update (name) on households to authenticated;
create policy rename_home on households for update using (is_member(id)) with check (is_member(id));
