alter table public.instagram_sale_posts add column if not exists media_kind text check (media_kind in ('reels','posts','stories'));
comment on column public.instagram_sale_posts.media_kind is 'Aba da galeria de onde o post foi ativado: reels, posts ou stories (origem do pedido).';
