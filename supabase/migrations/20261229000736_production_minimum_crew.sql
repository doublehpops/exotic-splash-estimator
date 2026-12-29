alter table private.production_shifts add constraint production_minimum_crew check (crew_size >= 3);
