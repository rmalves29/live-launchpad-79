import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { MessageSquare, QrCode, CheckCircle2, AlertCircle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';

/*
 * Quem usa: src/pages/config/Index.tsx.
 * Banco: lê a tabela `integration_whatsapp` da loja (connected_phone) só para mostrar se está conectado.
 * O botão leva para /whatsapp/conexao.
 */
/**
 * Configurações > WhatsApp (04/12/2026).
 * Antes havia aqui o campo manual "URL do Servidor WhatsApp" (servidor antigo). Lojas novas colavam
 * o link wa.me nele e ficavam sem conexão. Agora a conexão é sempre automática, em WhatsApp > Conexão:
 * a loja digita um nome e clica em Gerar QR Code. Este cartão só mostra o status e leva até lá.
 */
export function WhatsAppSettings() {
  const { tenant } = useTenant();
  const navigate = useNavigate();
  const [status, setStatus] = useState<{ conectado: boolean; numero: string | null } | null>(null);

  // Busca o status da conexão da loja; "conectado" = existe número conectado salvo.
  useEffect(() => {
    if (!tenant?.id) return;
    supabase
      .from('integration_whatsapp')
      .select('connected_phone, uazapi_token, zapi_instance_id')
      .eq('tenant_id', tenant.id)
      .maybeSingle()
      .then(({ data }) => {
        const d: any = data || {};
        setStatus({ conectado: !!d.connected_phone, numero: d.connected_phone || null });
      });
  }, [tenant?.id]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5" />
          WhatsApp
          {status?.conectado ? (
            <Badge className="bg-green-600 hover:bg-green-600 gap-1"><CheckCircle2 className="h-3 w-3" />Conectado</Badge>
          ) : status ? (
            <Badge variant="outline" className="gap-1 text-amber-700 border-amber-300"><AlertCircle className="h-3 w-3" />Não conectado</Badge>
          ) : null}
        </CardTitle>
        <CardDescription>
          {status?.conectado
            ? `Número conectado: ${status.numero}. As mensagens automáticas saem por ele.`
            : 'A conexão é automática: em WhatsApp > Conexão, digite um nome e clique em Gerar QR Code. Depois é só escanear com o celular.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Botão que leva à tela de conexão do WhatsApp */}
        <Button onClick={() => navigate('/whatsapp/conexao')} className="gap-2">
          <QrCode className="h-4 w-4" />
          {status?.conectado ? 'Ver conexão do WhatsApp' : 'Conectar WhatsApp (gerar QR Code)'}
        </Button>
      </CardContent>
    </Card>
  );
}
