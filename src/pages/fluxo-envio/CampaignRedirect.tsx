/**
 * Fluxo de Envio — link público de campanha (rota com :tenantSlug e :campaignSlug).
 * Não mostra nada: manda o navegador para a Edge Function `fe-campaign-redirect`, que registra o clique
 * e redireciona a pessoa para o grupo de WhatsApp da campanha.
 */
import { useEffect } from 'react';
import { useParams } from 'react-router-dom';

/** Lê os slugs da URL e redireciona para a função de redirecionamento da campanha. */
export default function CampaignRedirect() {
  const { tenantSlug, campaignSlug } = useParams();

  // Assim que tiver os dois slugs, troca a página pela URL da função (replace = não fica no histórico).
  useEffect(() => {
    if (!campaignSlug || !tenantSlug) return;
    const supabaseUrl = `https://hxtbsieodbtzgcvvkeqx.supabase.co`;
    const redirectUrl = `${supabaseUrl}/functions/v1/fe-campaign-redirect?slug=${encodeURIComponent(campaignSlug)}&tenant=${encodeURIComponent(tenantSlug)}`;
    window.location.replace(redirectUrl);
  }, [tenantSlug, campaignSlug]);

  // Render nothing — the browser follows the redirect to the group instantly.
  return null;
}
