-- Fluxo de Envio: mensagem com botão (texto do botão escolhido pela loja). Fica em carousel_cards (1 cartão).
alter table public.fe_messages drop constraint if exists fe_messages_content_type_check;
alter table public.fe_messages add constraint fe_messages_content_type_check
  check (content_type = any (array['text','image','audio','video','video_note','poll','carousel','button']));
