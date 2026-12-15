export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.4"
  }
  public: {
    Tables: {
      affiliate_products: {
        Row: {
          affiliate_id: string
          position: number
          product_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          affiliate_id: string
          position?: number
          product_id: number
          updated_at?: string
        }
        Update: {
          affiliate_id?: string
          position?: number
          product_id?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_products_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "affiliates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliate_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      affiliates: {
        Row: {
          access_token: string
          allow_coupons: boolean
          allow_flash: boolean
          allow_free_shipping: boolean
          code: string
          commission_percent: number
          coupon_max_active: number
          coupon_max_discount_pct: number
          coupon_min_order: number
          created_at: string
          email: string | null
          flash_max_concurrent: number
          flash_max_discount_pct: number
          flash_max_minutes: number
          free_ship_min: number | null
          id: string
          is_active: boolean
          name: string
          phone: string | null
          pix_key: string | null
          ship_min_order: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string
          allow_coupons?: boolean
          allow_flash?: boolean
          allow_free_shipping?: boolean
          code: string
          commission_percent?: number
          coupon_max_active?: number
          coupon_max_discount_pct?: number
          coupon_min_order?: number
          created_at?: string
          email?: string | null
          flash_max_concurrent?: number
          flash_max_discount_pct?: number
          flash_max_minutes?: number
          free_ship_min?: number | null
          id?: string
          is_active?: boolean
          name: string
          phone?: string | null
          pix_key?: string | null
          ship_min_order?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          access_token?: string
          allow_coupons?: boolean
          allow_flash?: boolean
          allow_free_shipping?: boolean
          code?: string
          commission_percent?: number
          coupon_max_active?: number
          coupon_max_discount_pct?: number
          coupon_min_order?: number
          created_at?: string
          email?: string | null
          flash_max_concurrent?: number
          flash_max_discount_pct?: number
          flash_max_minutes?: number
          free_ship_min?: number | null
          id?: string
          is_active?: boolean
          name?: string
          phone?: string | null
          pix_key?: string | null
          ship_min_order?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "affiliates_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "affiliates_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      agenda_config: {
        Row: {
          chave: string
          updated_at: string
          valor: string | null
        }
        ComputedFields: never
        Insert: {
          chave: string
          updated_at?: string
          valor?: string | null
        }
        Update: {
          chave?: string
          updated_at?: string
          valor?: string | null
        }
        Relationships: []
      }
      agenda_reunioes: {
        Row: {
          agendado_em: string | null
          aviso_rafael_5m_em: string | null
          aviso_rafael_em: string | null
          canal_venda: string | null
          cancelado_em: string | null
          cliente_confirmacao_em: string | null
          cliente_confirmacao_req_id: number | null
          cliente_email: string | null
          cliente_envio_status: string | null
          cliente_minutos_antes: number
          cliente_nome: string
          cliente_req_id: number | null
          cliente_telefone: string
          confirmacao_30m_em: string | null
          confirmacao_enviada_em: string | null
          confirmacao_status: string | null
          consentimento_em: string | null
          consentimento_whatsapp: boolean
          created_at: string
          cta_posicao: string | null
          duracao_min: number
          fbc: string | null
          fbclid: string | null
          fbp: string | null
          ga_client_id: string | null
          gbraid: string | null
          gclid: string | null
          google_event_id: string | null
          id: string
          inicio: string | null
          instagram: string | null
          ip_hash: string | null
          jarvis_lead_id: string | null
          landing_path: string | null
          lembrete_1h_em: string | null
          lembrete_d1_em: string | null
          lembrete_enviado_em: string | null
          maior_caos: string | null
          meet_link: string | null
          objecao: string | null
          observacoes: string | null
          origem: string
          pedidos_semana: string | null
          quem_atende: string | null
          reagendamentos: number
          recuperacao_enviada_em: string | null
          referrer: string | null
          resultado: string | null
          retorno_combinado_em: string | null
          status: string
          titulo: string
          token_reagendar: string | null
          updated_at: string
          user_agent: string | null
          utm_campaign: string | null
          utm_content: string | null
          utm_medium: string | null
          utm_source: string | null
          utm_term: string | null
          wbraid: string | null
          agenda_msg_cliente: string | null
          agenda_msg_confirmacao: string | null
        }
        ComputedFields: "agenda_msg_cliente" | "agenda_msg_confirmacao"
        Insert: {
          agendado_em?: string | null
          aviso_rafael_5m_em?: string | null
          aviso_rafael_em?: string | null
          canal_venda?: string | null
          cancelado_em?: string | null
          cliente_confirmacao_em?: string | null
          cliente_confirmacao_req_id?: number | null
          cliente_email?: string | null
          cliente_envio_status?: string | null
          cliente_minutos_antes?: number
          cliente_nome: string
          cliente_req_id?: number | null
          cliente_telefone: string
          confirmacao_30m_em?: string | null
          confirmacao_enviada_em?: string | null
          confirmacao_status?: string | null
          consentimento_em?: string | null
          consentimento_whatsapp?: boolean
          created_at?: string
          cta_posicao?: string | null
          duracao_min?: number
          fbc?: string | null
          fbclid?: string | null
          fbp?: string | null
          ga_client_id?: string | null
          gbraid?: string | null
          gclid?: string | null
          google_event_id?: string | null
          id?: string
          inicio?: string | null
          instagram?: string | null
          ip_hash?: string | null
          jarvis_lead_id?: string | null
          landing_path?: string | null
          lembrete_1h_em?: string | null
          lembrete_d1_em?: string | null
          lembrete_enviado_em?: string | null
          maior_caos?: string | null
          meet_link?: string | null
          objecao?: string | null
          observacoes?: string | null
          origem?: string
          pedidos_semana?: string | null
          quem_atende?: string | null
          reagendamentos?: number
          recuperacao_enviada_em?: string | null
          referrer?: string | null
          resultado?: string | null
          retorno_combinado_em?: string | null
          status?: string
          titulo?: string
          token_reagendar?: string | null
          updated_at?: string
          user_agent?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
          wbraid?: string | null
        }
        Update: {
          agendado_em?: string | null
          aviso_rafael_5m_em?: string | null
          aviso_rafael_em?: string | null
          canal_venda?: string | null
          cancelado_em?: string | null
          cliente_confirmacao_em?: string | null
          cliente_confirmacao_req_id?: number | null
          cliente_email?: string | null
          cliente_envio_status?: string | null
          cliente_minutos_antes?: number
          cliente_nome?: string
          cliente_req_id?: number | null
          cliente_telefone?: string
          confirmacao_30m_em?: string | null
          confirmacao_enviada_em?: string | null
          confirmacao_status?: string | null
          consentimento_em?: string | null
          consentimento_whatsapp?: boolean
          created_at?: string
          cta_posicao?: string | null
          duracao_min?: number
          fbc?: string | null
          fbclid?: string | null
          fbp?: string | null
          ga_client_id?: string | null
          gbraid?: string | null
          gclid?: string | null
          google_event_id?: string | null
          id?: string
          inicio?: string | null
          instagram?: string | null
          ip_hash?: string | null
          jarvis_lead_id?: string | null
          landing_path?: string | null
          lembrete_1h_em?: string | null
          lembrete_d1_em?: string | null
          lembrete_enviado_em?: string | null
          maior_caos?: string | null
          meet_link?: string | null
          objecao?: string | null
          observacoes?: string | null
          origem?: string
          pedidos_semana?: string | null
          quem_atende?: string | null
          reagendamentos?: number
          recuperacao_enviada_em?: string | null
          referrer?: string | null
          resultado?: string | null
          retorno_combinado_em?: string | null
          status?: string
          titulo?: string
          token_reagendar?: string | null
          updated_at?: string
          user_agent?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
          wbraid?: string | null
        }
        Relationships: []
      }
      announcement_dismissals: {
        Row: {
          announcement_id: string
          dismissed_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          announcement_id: string
          dismissed_at?: string
          id?: string
          user_id: string
        }
        Update: {
          announcement_id?: string
          dismissed_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcement_dismissals_announcement_id_fkey"
            columns: ["announcement_id"]
            isOneToOne: false
            referencedRelation: "announcements"
            referencedColumns: ["id"]
          },
        ]
      }
      announcement_views: {
        Row: {
          announcement_id: string
          first_viewed_at: string
          id: string
          last_viewed_at: string
          seconds_watched: number
          tenant_id: string | null
          tenant_name: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          announcement_id: string
          first_viewed_at?: string
          id?: string
          last_viewed_at?: string
          seconds_watched?: number
          tenant_id?: string | null
          tenant_name?: string | null
          user_id: string
        }
        Update: {
          announcement_id?: string
          first_viewed_at?: string
          id?: string
          last_viewed_at?: string
          seconds_watched?: number
          tenant_id?: string | null
          tenant_name?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcement_views_announcement_id_fkey"
            columns: ["announcement_id"]
            isOneToOne: false
            referencedRelation: "announcements"
            referencedColumns: ["id"]
          },
        ]
      }
      announcements: {
        Row: {
          body: string | null
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          is_active: boolean
          media_url: string | null
          starts_at: string | null
          title: string
          type: string
          updated_at: string
          youtube_url: string | null
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          is_active?: boolean
          media_url?: string | null
          starts_at?: string | null
          title: string
          type: string
          updated_at?: string
          youtube_url?: string | null
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          is_active?: boolean
          media_url?: string | null
          starts_at?: string | null
          title?: string
          type?: string
          updated_at?: string
          youtube_url?: string | null
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          created_at: string
          default_diameter_cm: number | null
          default_height_cm: number | null
          default_length_cm: number | null
          default_weight_kg: number | null
          default_width_cm: number | null
          handling_days: number | null
          health_alert_phone: string | null
          id: number
          onboarding_approver_phone: string | null
          public_base_url: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_diameter_cm?: number | null
          default_height_cm?: number | null
          default_length_cm?: number | null
          default_weight_kg?: number | null
          default_width_cm?: number | null
          handling_days?: number | null
          health_alert_phone?: string | null
          id?: number
          onboarding_approver_phone?: string | null
          public_base_url?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_diameter_cm?: number | null
          default_height_cm?: number | null
          default_length_cm?: number | null
          default_weight_kg?: number | null
          default_width_cm?: number | null
          handling_days?: number | null
          health_alert_phone?: string | null
          id?: number
          onboarding_approver_phone?: string | null
          public_base_url?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      archive_files: {
        Row: {
          compressed_size_bytes: number
          created_at: string
          error_message: string | null
          id: string
          period_end: string
          period_start: string
          row_count: number
          size_bytes: number
          source_table: string
          status: string
          storage_path: string
        }
        ComputedFields: never
        Insert: {
          compressed_size_bytes?: number
          created_at?: string
          error_message?: string | null
          id?: string
          period_end: string
          period_start: string
          row_count?: number
          size_bytes?: number
          source_table: string
          status?: string
          storage_path: string
        }
        Update: {
          compressed_size_bytes?: number
          created_at?: string
          error_message?: string | null
          id?: string
          period_end?: string
          period_start?: string
          row_count?: number
          size_bytes?: number
          source_table?: string
          status?: string
          storage_path?: string
        }
        Relationships: []
      }
      assinaturas_pendentes: {
        Row: {
          aceite_termos_em: string
          asaas_customer_id: string | null
          asaas_last_payment_id: string | null
          asaas_payment_link_id: string | null
          asaas_subscription_id: string | null
          attribution: NonNullable<Json>
          aviso_rafael_em: string | null
          card_brand: string | null
          card_last4: string | null
          checkout_url: string | null
          created_at: string
          cupom: string | null
          documento: string
          documento_tipo: string
          email: string
          empresa_email: string | null
          event_id: string | null
          expires_at: string
          falha_motivo: string | null
          id: string
          implantacao_valor: number
          instagram: string | null
          ip_hash: string | null
          link_senha_enviado_em: string | null
          logo_url: string | null
          loja_nome: string
          nome: string
          pagarme_card_id: string | null
          pagarme_charge_id: string | null
          pagarme_code: string | null
          pagarme_customer_code: string | null
          pagarme_customer_id: string | null
          pagarme_order_id: string | null
          pagarme_payment_link_id: string | null
          pagarme_status: string | null
          pagarme_subscription_id: string | null
          paid_at: string | null
          plano: string | null
          plano_preco: number
          provisioned_at: string | null
          status: string
          tenant_id: string | null
          tentativas_pagamento: number
          token: string
          updated_at: string
          user_agent: string | null
          user_id: string | null
          valor_primeira: number | null
          whats_cliente_em: string | null
          whats_cliente_erro: string | null
          whatsapp: string
        }
        ComputedFields: never
        Insert: {
          aceite_termos_em: string
          asaas_customer_id?: string | null
          asaas_last_payment_id?: string | null
          asaas_payment_link_id?: string | null
          asaas_subscription_id?: string | null
          attribution?: NonNullable<Json>
          aviso_rafael_em?: string | null
          card_brand?: string | null
          card_last4?: string | null
          checkout_url?: string | null
          created_at?: string
          cupom?: string | null
          documento: string
          documento_tipo: string
          email: string
          empresa_email?: string | null
          event_id?: string | null
          expires_at?: string
          falha_motivo?: string | null
          id?: string
          implantacao_valor?: number
          instagram?: string | null
          ip_hash?: string | null
          link_senha_enviado_em?: string | null
          logo_url?: string | null
          loja_nome: string
          nome: string
          pagarme_card_id?: string | null
          pagarme_charge_id?: string | null
          pagarme_code?: string | null
          pagarme_customer_code?: string | null
          pagarme_customer_id?: string | null
          pagarme_order_id?: string | null
          pagarme_payment_link_id?: string | null
          pagarme_status?: string | null
          pagarme_subscription_id?: string | null
          paid_at?: string | null
          plano?: string | null
          plano_preco?: number
          provisioned_at?: string | null
          status?: string
          tenant_id?: string | null
          tentativas_pagamento?: number
          token: string
          updated_at?: string
          user_agent?: string | null
          user_id?: string | null
          valor_primeira?: number | null
          whats_cliente_em?: string | null
          whats_cliente_erro?: string | null
          whatsapp: string
        }
        Update: {
          aceite_termos_em?: string
          asaas_customer_id?: string | null
          asaas_last_payment_id?: string | null
          asaas_payment_link_id?: string | null
          asaas_subscription_id?: string | null
          attribution?: NonNullable<Json>
          aviso_rafael_em?: string | null
          card_brand?: string | null
          card_last4?: string | null
          checkout_url?: string | null
          created_at?: string
          cupom?: string | null
          documento?: string
          documento_tipo?: string
          email?: string
          empresa_email?: string | null
          event_id?: string | null
          expires_at?: string
          falha_motivo?: string | null
          id?: string
          implantacao_valor?: number
          instagram?: string | null
          ip_hash?: string | null
          link_senha_enviado_em?: string | null
          logo_url?: string | null
          loja_nome?: string
          nome?: string
          pagarme_card_id?: string | null
          pagarme_charge_id?: string | null
          pagarme_code?: string | null
          pagarme_customer_code?: string | null
          pagarme_customer_id?: string | null
          pagarme_order_id?: string | null
          pagarme_payment_link_id?: string | null
          pagarme_status?: string | null
          pagarme_subscription_id?: string | null
          paid_at?: string | null
          plano?: string | null
          plano_preco?: number
          provisioned_at?: string | null
          status?: string
          tenant_id?: string | null
          tentativas_pagamento?: number
          token?: string
          updated_at?: string
          user_agent?: string | null
          user_id?: string | null
          valor_primeira?: number | null
          whats_cliente_em?: string | null
          whats_cliente_erro?: string | null
          whatsapp?: string
        }
        Relationships: [
          {
            foreignKeyName: "assinaturas_pendentes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assinaturas_pendentes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string | null
          entity: string
          entity_id: string | null
          id: string
          meta: Json | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string | null
          entity: string
          entity_id?: string | null
          id?: string
          meta?: Json | null
          tenant_id?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string | null
          entity?: string
          entity_id?: string | null
          id?: string
          meta?: Json | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_login_failures: {
        Row: {
          created_at: string
          id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: number
          user_id: string
        }
        Update: {
          created_at?: string
          id?: number
          user_id?: string
        }
        Relationships: []
      }
      bling_sync_logs: {
        Row: {
          action: string
          bling_id: string | null
          created_at: string
          details: string | null
          entity_id: string | null
          entity_type: string
          id: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          bling_id?: string | null
          created_at?: string
          details?: string | null
          entity_id?: string | null
          entity_type: string
          id?: string
          status: string
          tenant_id: string
        }
        Update: {
          action?: string
          bling_id?: string | null
          created_at?: string
          details?: string | null
          entity_id?: string | null
          entity_type?: string
          id?: string
          status?: string
          tenant_id?: string
        }
        Relationships: []
      }
      bling_webhook_events: {
        Row: {
          created_at: string
          event: string | null
          event_id: string
          result: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event?: string | null
          event_id: string
          result?: string | null
          tenant_id?: string | null
        }
        Update: {
          created_at?: string
          event?: string | null
          event_id?: string
          result?: string | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bling_webhook_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bling_webhook_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      cart_items: {
        Row: {
          cart_id: number
          created_at: string | null
          id: number
          printed: boolean
          product_code: string | null
          product_id: number | null
          product_image_url: string | null
          product_name: string | null
          qty: number
          tenant_id: string
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          cart_id: number
          created_at?: string | null
          id?: number
          printed?: boolean
          product_code?: string | null
          product_id?: number | null
          product_image_url?: string | null
          product_name?: string | null
          qty?: number
          tenant_id: string
          unit_price: number
        }
        Update: {
          cart_id?: number
          created_at?: string | null
          id?: number
          printed?: boolean
          product_code?: string | null
          product_id?: number | null
          product_image_url?: string | null
          product_name?: string | null
          qty?: number
          tenant_id?: string
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "cart_items_cart_id_fkey"
            columns: ["cart_id"]
            isOneToOne: false
            referencedRelation: "carts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      carts: {
        Row: {
          created_at: string | null
          customer_instagram: string | null
          customer_phone: string
          customer_tiktok: string | null
          event_date: string
          event_type: string
          id: number
          status: Database["public"]["Enums"]["cart_status"]
          tenant_id: string
          whatsapp_group_name: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          customer_instagram?: string | null
          customer_phone: string
          customer_tiktok?: string | null
          event_date: string
          event_type: string
          id?: number
          status?: Database["public"]["Enums"]["cart_status"]
          tenant_id: string
          whatsapp_group_name?: string | null
        }
        Update: {
          created_at?: string | null
          customer_instagram?: string | null
          customer_phone?: string
          customer_tiktok?: string | null
          event_date?: string
          event_type?: string
          id?: number
          status?: Database["public"]["Enums"]["cart_status"]
          tenant_id?: string
          whatsapp_group_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "carts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "carts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      cleanup_runs: {
        Row: {
          batches: number
          count_after: number | null
          count_before: number | null
          cutoff_at: string
          date_column: string
          deleted: number
          error: string | null
          finished_at: string | null
          id: number
          policy: string
          size_after: string | null
          size_before: string | null
          started_at: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          batches?: number
          count_after?: number | null
          count_before?: number | null
          cutoff_at: string
          date_column: string
          deleted?: number
          error?: string | null
          finished_at?: string | null
          id?: number
          policy: string
          size_after?: string | null
          size_before?: string | null
          started_at?: string
          table_name: string
        }
        Update: {
          batches?: number
          count_after?: number | null
          count_before?: number | null
          cutoff_at?: string
          date_column?: string
          deleted?: number
          error?: string | null
          finished_at?: string | null
          id?: number
          policy?: string
          size_after?: string | null
          size_before?: string | null
          started_at?: string
          table_name?: string
        }
        Relationships: []
      }
      correios_auto_remessa_log: {
        Row: {
          attempts: number
          created_at: string
          error: string | null
          last_attempt_at: string
          order_id: number
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          error?: string | null
          last_attempt_at?: string
          order_id: number
          status?: string
          tenant_id: string
        }
        Update: {
          attempts?: number
          created_at?: string
          error?: string | null
          last_attempt_at?: string
          order_id?: number
          status?: string
          tenant_id?: string
        }
        Relationships: []
      }
      coupons: {
        Row: {
          affiliate_id: string | null
          apply_to_promotional: boolean
          auto_apply: boolean
          channel: string
          code: string
          created_at: string
          description: string | null
          discount_type: string
          discount_value: number
          expires_at: string | null
          id: number
          is_active: boolean
          min_items_quantity: number | null
          min_purchase_amount: number | null
          progressive_tiers: Json | null
          starts_at: string | null
          tenant_id: string | null
          updated_at: string
          usage_limit: number | null
          used_count: number
        }
        ComputedFields: never
        Insert: {
          affiliate_id?: string | null
          apply_to_promotional?: boolean
          auto_apply?: boolean
          channel?: string
          code: string
          created_at?: string
          description?: string | null
          discount_type: string
          discount_value: number
          expires_at?: string | null
          id?: number
          is_active?: boolean
          min_items_quantity?: number | null
          min_purchase_amount?: number | null
          progressive_tiers?: Json | null
          starts_at?: string | null
          tenant_id?: string | null
          updated_at?: string
          usage_limit?: number | null
          used_count?: number
        }
        Update: {
          affiliate_id?: string | null
          apply_to_promotional?: boolean
          auto_apply?: boolean
          channel?: string
          code?: string
          created_at?: string
          description?: string | null
          discount_type?: string
          discount_value?: number
          expires_at?: string | null
          id?: number
          is_active?: boolean
          min_items_quantity?: number | null
          min_purchase_amount?: number | null
          progressive_tiers?: Json | null
          starts_at?: string | null
          tenant_id?: string | null
          updated_at?: string
          usage_limit?: number | null
          used_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "coupons_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "affiliates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupons_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupons_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_agent_status: {
        Row: {
          agent_label: string
          agent_slug: string
          demanda: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_label: string
          agent_slug: string
          demanda?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          agent_label?: string
          agent_slug?: string
          demanda?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      cron_logs_backups: {
        Row: {
          created_at: string
          cutoff_at: string | null
          deleted_rows: number | null
          drive_file_id: string | null
          drive_file_name: string | null
          drive_file_size_bytes: number | null
          drive_file_url: string | null
          dry_run: boolean | null
          duration_ms: number | null
          error_message: string | null
          id: number
          retention_days: number | null
          rows_exported: number | null
          success: boolean | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cutoff_at?: string | null
          deleted_rows?: number | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_file_size_bytes?: number | null
          drive_file_url?: string | null
          dry_run?: boolean | null
          duration_ms?: number | null
          error_message?: string | null
          id?: number
          retention_days?: number | null
          rows_exported?: number | null
          success?: boolean | null
        }
        Update: {
          created_at?: string
          cutoff_at?: string | null
          deleted_rows?: number | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_file_size_bytes?: number | null
          drive_file_url?: string | null
          dry_run?: boolean | null
          duration_ms?: number | null
          error_message?: string | null
          id?: number
          retention_days?: number | null
          rows_exported?: number | null
          success?: boolean | null
        }
        Relationships: []
      }
      custom_shipping_options: {
        Row: {
          carrier_service_id: number | null
          carrier_service_name: string | null
          channel: string
          coverage_cep_ranges: string[] | null
          coverage_city: string | null
          coverage_state: string | null
          coverage_states: string[] | null
          coverage_type: string | null
          created_at: string
          delivery_days: number
          description: string | null
          free_shipping_min_order: number | null
          id: string
          is_active: boolean
          name: string
          price: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          carrier_service_id?: number | null
          carrier_service_name?: string | null
          channel?: string
          coverage_cep_ranges?: string[] | null
          coverage_city?: string | null
          coverage_state?: string | null
          coverage_states?: string[] | null
          coverage_type?: string | null
          created_at?: string
          delivery_days?: number
          description?: string | null
          free_shipping_min_order?: number | null
          id?: string
          is_active?: boolean
          name: string
          price?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          carrier_service_id?: number | null
          carrier_service_name?: string | null
          channel?: string
          coverage_cep_ranges?: string[] | null
          coverage_city?: string | null
          coverage_state?: string | null
          coverage_states?: string[] | null
          coverage_type?: string | null
          created_at?: string
          delivery_days?: number
          description?: string | null
          free_shipping_min_order?: number | null
          id?: string
          is_active?: boolean
          name?: string
          price?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_shipping_options_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_shipping_options_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_whatsapp_groups: {
        Row: {
          created_at: string | null
          customer_name: string | null
          customer_phone: string
          group_display_name: string | null
          id: number
          tenant_id: string
          updated_at: string | null
          whatsapp_group_name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          customer_name?: string | null
          customer_phone: string
          group_display_name?: string | null
          id?: number
          tenant_id: string
          updated_at?: string | null
          whatsapp_group_name: string
        }
        Update: {
          created_at?: string | null
          customer_name?: string | null
          customer_phone?: string
          group_display_name?: string | null
          id?: number
          tenant_id?: string
          updated_at?: string | null
          whatsapp_group_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_whatsapp_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_whatsapp_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          bling_contact_id: number | null
          cep: string | null
          city: string | null
          complement: string | null
          consentimento_ativo: boolean | null
          cpf: string | null
          created_at: string | null
          data_permissao: string | null
          email: string | null
          id: number
          instagram: string | null
          is_blocked: boolean | null
          name: string | null
          neighborhood: string | null
          number: string | null
          olist_contact_id: number | null
          phone: string
          profile_picture_url: string | null
          state: string | null
          street: string | null
          tenant_id: string
          tiktok: string | null
          ultimo_sorteio_ganho: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          bling_contact_id?: number | null
          cep?: string | null
          city?: string | null
          complement?: string | null
          consentimento_ativo?: boolean | null
          cpf?: string | null
          created_at?: string | null
          data_permissao?: string | null
          email?: string | null
          id?: number
          instagram?: string | null
          is_blocked?: boolean | null
          name?: string | null
          neighborhood?: string | null
          number?: string | null
          olist_contact_id?: number | null
          phone: string
          profile_picture_url?: string | null
          state?: string | null
          street?: string | null
          tenant_id: string
          tiktok?: string | null
          ultimo_sorteio_ganho?: string | null
          updated_at?: string | null
        }
        Update: {
          bling_contact_id?: number | null
          cep?: string | null
          city?: string | null
          complement?: string | null
          consentimento_ativo?: boolean | null
          cpf?: string | null
          created_at?: string | null
          data_permissao?: string | null
          email?: string | null
          id?: number
          instagram?: string | null
          is_blocked?: boolean | null
          name?: string | null
          neighborhood?: string | null
          number?: string | null
          olist_contact_id?: number | null
          phone?: string
          profile_picture_url?: string | null
          state?: string | null
          street?: string | null
          tenant_id?: string
          tiktok?: string | null
          ultimo_sorteio_ganho?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      erp_stock_sync_state: {
        Row: {
          changes_last_run: number
          cursor: string | null
          deposit_source: string | null
          erp: string
          last_change_at: string | null
          last_error: string | null
          last_event_at: string | null
          last_full_cycle_at: string | null
          last_run_at: string | null
          link_cursor: string | null
          linked_last_run: number
          paused_reason: string | null
          safety_ack: boolean
          tenant_id: string
          unlinked_count: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          changes_last_run?: number
          cursor?: string | null
          deposit_source?: string | null
          erp: string
          last_change_at?: string | null
          last_error?: string | null
          last_event_at?: string | null
          last_full_cycle_at?: string | null
          last_run_at?: string | null
          link_cursor?: string | null
          linked_last_run?: number
          paused_reason?: string | null
          safety_ack?: boolean
          tenant_id: string
          unlinked_count?: number | null
          updated_at?: string
        }
        Update: {
          changes_last_run?: number
          cursor?: string | null
          deposit_source?: string | null
          erp?: string
          last_change_at?: string | null
          last_error?: string | null
          last_event_at?: string | null
          last_full_cycle_at?: string | null
          last_run_at?: string | null
          link_cursor?: string | null
          linked_last_run?: number
          paused_reason?: string | null
          safety_ack?: boolean
          tenant_id?: string
          unlinked_count?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "erp_stock_sync_state_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "erp_stock_sync_state_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      event_raffle_draws: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          event_date: string
          event_type: string
          excluir_sorteados: boolean
          id: string
          order_ids: number[]
          participants_count: number
          payment_status: string
          request_id: string
          somente_pagos: boolean
          tenant_id: string
          winner_instagram: string | null
          winner_key: string
          winner_name: string | null
          winner_phone: string | null
          winner_tiktok: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          event_date: string
          event_type: string
          excluir_sorteados: boolean
          id?: string
          order_ids?: number[]
          participants_count: number
          payment_status: string
          request_id: string
          somente_pagos: boolean
          tenant_id: string
          winner_instagram?: string | null
          winner_key: string
          winner_name?: string | null
          winner_phone?: string | null
          winner_tiktok?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          event_date?: string
          event_type?: string
          excluir_sorteados?: boolean
          id?: string
          order_ids?: number[]
          participants_count?: number
          payment_status?: string
          request_id?: string
          somente_pagos?: boolean
          tenant_id?: string
          winner_instagram?: string | null
          winner_key?: string
          winner_name?: string | null
          winner_phone?: string | null
          winner_tiktok?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "event_raffle_draws_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_raffle_draws_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_auto_messages: {
        Row: {
          campaign_id: string | null
          content_text: string | null
          content_type: string
          created_at: string | null
          event_type: string
          group_id: string | null
          id: string
          is_active: boolean | null
          last_sent_at: string | null
          media_url: string | null
          sent_count: number
          tenant_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          campaign_id?: string | null
          content_text?: string | null
          content_type?: string
          created_at?: string | null
          event_type: string
          group_id?: string | null
          id?: string
          is_active?: boolean | null
          last_sent_at?: string | null
          media_url?: string | null
          sent_count?: number
          tenant_id: string
          updated_at?: string | null
        }
        Update: {
          campaign_id?: string | null
          content_text?: string | null
          content_type?: string
          created_at?: string | null
          event_type?: string
          group_id?: string | null
          id?: string
          is_active?: boolean | null
          last_sent_at?: string | null
          media_url?: string | null
          sent_count?: number
          tenant_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fe_auto_messages_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "fe_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_auto_messages_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "fe_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_auto_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_auto_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_campaign_groups: {
        Row: {
          campaign_id: string
          created_at: string | null
          group_id: string
          id: string
          sort_order: number | null
          weight_percent: number | null
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          created_at?: string | null
          group_id: string
          id?: string
          sort_order?: number | null
          weight_percent?: number | null
        }
        Update: {
          campaign_id?: string
          created_at?: string | null
          group_id?: string
          id?: string
          sort_order?: number | null
          weight_percent?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "fe_campaign_groups_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "fe_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_campaign_groups_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "fe_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_campaigns: {
        Row: {
          auto_spawn_enabled: boolean
          created_at: string | null
          description: string | null
          facebook_pixel_id: string | null
          group_template: Json | null
          id: string
          is_active: boolean | null
          is_entry_open: boolean | null
          last_spawn_at: string | null
          name: string
          slug: string
          spawn_margin: number
          stats_since: string | null
          tenant_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          auto_spawn_enabled?: boolean
          created_at?: string | null
          description?: string | null
          facebook_pixel_id?: string | null
          group_template?: Json | null
          id?: string
          is_active?: boolean | null
          is_entry_open?: boolean | null
          last_spawn_at?: string | null
          name: string
          slug: string
          spawn_margin?: number
          stats_since?: string | null
          tenant_id: string
          updated_at?: string | null
        }
        Update: {
          auto_spawn_enabled?: boolean
          created_at?: string | null
          description?: string | null
          facebook_pixel_id?: string | null
          group_template?: Json | null
          id?: string
          is_active?: boolean | null
          is_entry_open?: boolean | null
          last_spawn_at?: string | null
          name?: string
          slug?: string
          spawn_margin?: number
          stats_since?: string | null
          tenant_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fe_campaigns_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_campaigns_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_group_events: {
        Row: {
          campaign_id: string | null
          click_id: string | null
          created_at: string | null
          event_type: string
          group_id: string | null
          group_jid: string | null
          id: string
          phone: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_id?: string | null
          click_id?: string | null
          created_at?: string | null
          event_type: string
          group_id?: string | null
          group_jid?: string | null
          id?: string
          phone?: string | null
          tenant_id: string
        }
        Update: {
          campaign_id?: string | null
          click_id?: string | null
          created_at?: string | null
          event_type?: string
          group_id?: string | null
          group_jid?: string | null
          id?: string
          phone?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fe_group_events_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "fe_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_group_events_click_id_fkey"
            columns: ["click_id"]
            isOneToOne: false
            referencedRelation: "fe_link_clicks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_group_events_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "fe_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_group_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_group_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_group_events_backups: {
        Row: {
          cutoff_at: string
          deleted_rows: number | null
          drive_file_id: string | null
          drive_file_name: string | null
          drive_file_size_bytes: number | null
          drive_file_url: string | null
          dry_run: boolean
          duration_ms: number | null
          error_message: string | null
          executed_at: string
          id: number
          retention_days: number
          rows_exported: number | null
          success: boolean
        }
        ComputedFields: never
        Insert: {
          cutoff_at: string
          deleted_rows?: number | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_file_size_bytes?: number | null
          drive_file_url?: string | null
          dry_run?: boolean
          duration_ms?: number | null
          error_message?: string | null
          executed_at?: string
          id?: number
          retention_days: number
          rows_exported?: number | null
          success?: boolean
        }
        Update: {
          cutoff_at?: string
          deleted_rows?: number | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_file_size_bytes?: number | null
          drive_file_url?: string | null
          dry_run?: boolean
          duration_ms?: number | null
          error_message?: string | null
          executed_at?: string
          id?: number
          retention_days?: number
          rows_exported?: number | null
          success?: boolean
        }
        Relationships: []
      }
      fe_groups: {
        Row: {
          created_at: string | null
          group_jid: string
          group_name: string
          id: string
          invite_link: string | null
          is_active: boolean | null
          is_admin: boolean
          is_entry_open: boolean | null
          max_participants: number | null
          participant_count: number | null
          tenant_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          group_jid: string
          group_name: string
          id?: string
          invite_link?: string | null
          is_active?: boolean | null
          is_admin?: boolean
          is_entry_open?: boolean | null
          max_participants?: number | null
          participant_count?: number | null
          tenant_id: string
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          group_jid?: string
          group_name?: string
          id?: string
          invite_link?: string | null
          is_active?: boolean | null
          is_admin?: boolean
          is_entry_open?: boolean | null
          max_participants?: number | null
          participant_count?: number | null
          tenant_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fe_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_link_clicks: {
        Row: {
          campaign_id: string
          clicked_at: string | null
          id: string
          ip_hash: string | null
          matched_event_id: string | null
          redirected_group_id: string | null
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          clicked_at?: string | null
          id?: string
          ip_hash?: string | null
          matched_event_id?: string | null
          redirected_group_id?: string | null
          user_agent?: string | null
        }
        Update: {
          campaign_id?: string
          clicked_at?: string | null
          id?: string
          ip_hash?: string | null
          matched_event_id?: string | null
          redirected_group_id?: string | null
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fe_link_clicks_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "fe_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_link_clicks_matched_event_id_fkey"
            columns: ["matched_event_id"]
            isOneToOne: false
            referencedRelation: "fe_group_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_link_clicks_redirected_group_id_fkey"
            columns: ["redirected_group_id"]
            isOneToOne: false
            referencedRelation: "fe_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_message_replies: {
        Row: {
          created_at: string
          fe_message_id: string
          group_id: string | null
          id: string
          participant_name: string | null
          participant_phone: string
          quoted_message_id: string
          replied_at: string
          reply_text: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          fe_message_id: string
          group_id?: string | null
          id?: string
          participant_name?: string | null
          participant_phone: string
          quoted_message_id: string
          replied_at?: string
          reply_text?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          fe_message_id?: string
          group_id?: string | null
          id?: string
          participant_name?: string | null
          participant_phone?: string
          quoted_message_id?: string
          replied_at?: string
          reply_text?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fe_message_replies_fe_message_id_fkey"
            columns: ["fe_message_id"]
            isOneToOne: false
            referencedRelation: "fe_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_message_replies_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "fe_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_messages: {
        Row: {
          campaign_id: string | null
          carousel_cards: Json | null
          content_text: string | null
          content_type: string
          created_at: string | null
          delay_seconds: number
          depends_on: string | null
          error_message: string | null
          group_id: string | null
          id: string
          media_url: string | null
          poll_options: Json | null
          poll_selectable_count: number | null
          scheduled_at: string | null
          sent_at: string | null
          sequence_id: string | null
          sequence_step: number
          status: string
          tenant_id: string
          updated_at: string | null
          view_once: boolean
          wa_message_id: string | null
        }
        ComputedFields: never
        Insert: {
          campaign_id?: string | null
          carousel_cards?: Json | null
          content_text?: string | null
          content_type?: string
          created_at?: string | null
          delay_seconds?: number
          depends_on?: string | null
          error_message?: string | null
          group_id?: string | null
          id?: string
          media_url?: string | null
          poll_options?: Json | null
          poll_selectable_count?: number | null
          scheduled_at?: string | null
          sent_at?: string | null
          sequence_id?: string | null
          sequence_step?: number
          status?: string
          tenant_id: string
          updated_at?: string | null
          view_once?: boolean
          wa_message_id?: string | null
        }
        Update: {
          campaign_id?: string | null
          carousel_cards?: Json | null
          content_text?: string | null
          content_type?: string
          created_at?: string | null
          delay_seconds?: number
          depends_on?: string | null
          error_message?: string | null
          group_id?: string | null
          id?: string
          media_url?: string | null
          poll_options?: Json | null
          poll_selectable_count?: number | null
          scheduled_at?: string | null
          sent_at?: string | null
          sequence_id?: string | null
          sequence_step?: number
          status?: string
          tenant_id?: string
          updated_at?: string | null
          view_once?: boolean
          wa_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fe_messages_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "fe_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_messages_depends_on_fkey"
            columns: ["depends_on"]
            isOneToOne: false
            referencedRelation: "fe_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_messages_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "fe_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_return_automations: {
        Row: {
          campaign_ids: string[]
          cooldown_hours: number
          coupon_code: string
          created_at: string
          delay_minutes: number
          group_ids: string[]
          id: string
          invite_message: string
          is_active: boolean
          name: string
          reward_message: string
          tenant_id: string
          updated_at: string
          validity_days: number
        }
        ComputedFields: never
        Insert: {
          campaign_ids?: string[]
          cooldown_hours?: number
          coupon_code: string
          created_at?: string
          delay_minutes?: number
          group_ids?: string[]
          id?: string
          invite_message: string
          is_active?: boolean
          name: string
          reward_message: string
          tenant_id: string
          updated_at?: string
          validity_days?: number
        }
        Update: {
          campaign_ids?: string[]
          cooldown_hours?: number
          coupon_code?: string
          created_at?: string
          delay_minutes?: number
          group_ids?: string[]
          id?: string
          invite_message?: string
          is_active?: boolean
          name?: string
          reward_message?: string
          tenant_id?: string
          updated_at?: string
          validity_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "fe_return_automations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_return_automations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      fe_return_pending: {
        Row: {
          automation_id: string
          created_at: string
          error_message: string | null
          expires_at: string
          group_id: string | null
          group_jid: string
          id: string
          invite_send_at: string
          invite_sent_at: string | null
          phone: string
          reward_sent_at: string | null
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          automation_id: string
          created_at?: string
          error_message?: string | null
          expires_at: string
          group_id?: string | null
          group_jid: string
          id?: string
          invite_send_at: string
          invite_sent_at?: string | null
          phone: string
          reward_sent_at?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          automation_id?: string
          created_at?: string
          error_message?: string | null
          expires_at?: string
          group_id?: string | null
          group_jid?: string
          id?: string
          invite_send_at?: string
          invite_sent_at?: string | null
          phone?: string
          reward_sent_at?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fe_return_pending_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "fe_return_automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_return_pending_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "fe_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_return_pending_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fe_return_pending_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      gifts: {
        Row: {
          auto_apply: boolean
          channel: string
          created_at: string
          description: string | null
          id: number
          image_url: string | null
          is_active: boolean
          minimum_purchase_amount: number
          name: string
          quantity: number | null
          tenant_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_apply?: boolean
          channel?: string
          created_at?: string
          description?: string | null
          id?: number
          image_url?: string | null
          is_active?: boolean
          minimum_purchase_amount: number
          name: string
          quantity?: number | null
          tenant_id?: string | null
          updated_at?: string
        }
        Update: {
          auto_apply?: boolean
          channel?: string
          created_at?: string
          description?: string | null
          id?: number
          image_url?: string | null
          is_active?: boolean
          minimum_purchase_amount?: number
          name?: string
          quantity?: number | null
          tenant_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "gifts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gifts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      group_last_message: {
        Row: {
          group_jid: string
          message_id: string
          received_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          group_jid: string
          message_id: string
          received_at?: string
          tenant_id: string
        }
        Update: {
          group_jid?: string
          message_id?: string
          received_at?: string
          tenant_id?: string
        }
        Relationships: []
      }
      group_member_snapshots: {
        Row: {
          attempted_at: string
          error: string | null
          group_jid: string
          group_name: string | null
          member_count: number | null
          members: NonNullable<Json>
          no_phone_count: number | null
          read_at: string | null
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string
          error?: string | null
          group_jid: string
          group_name?: string | null
          member_count?: number | null
          members?: NonNullable<Json>
          no_phone_count?: number | null
          read_at?: string | null
          status?: string
          tenant_id: string
        }
        Update: {
          attempted_at?: string
          error?: string | null
          group_jid?: string
          group_name?: string | null
          member_count?: number | null
          members?: NonNullable<Json>
          no_phone_count?: number | null
          read_at?: string | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_member_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_member_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      group_raffles: {
        Row: {
          created_at: string
          created_by: string | null
          excluded_admins: number
          excluded_phones: string[]
          groups: NonNullable<Json>
          groups_count: number
          groups_failed: NonNullable<Json>
          id: string
          no_phone_count: number
          participants_count: number
          tenant_id: string
          winners: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          excluded_admins?: number
          excluded_phones?: string[]
          groups?: NonNullable<Json>
          groups_count?: number
          groups_failed?: NonNullable<Json>
          id?: string
          no_phone_count?: number
          participants_count?: number
          tenant_id: string
          winners?: NonNullable<Json>
        }
        Update: {
          created_at?: string
          created_by?: string | null
          excluded_admins?: number
          excluded_phones?: string[]
          groups?: NonNullable<Json>
          groups_count?: number
          groups_failed?: NonNullable<Json>
          id?: string
          no_phone_count?: number
          participants_count?: number
          tenant_id?: string
          winners?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "group_raffles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_raffles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      health_alerts_log: {
        Row: {
          detail: Json | null
          id: number
          rule_key: string
          sent_at: string
          sent_to: string | null
          severity: string
          title: string
        }
        ComputedFields: never
        Insert: {
          detail?: Json | null
          id?: number
          rule_key: string
          sent_at?: string
          sent_to?: string | null
          severity?: string
          title: string
        }
        Update: {
          detail?: Json | null
          id?: number
          rule_key?: string
          sent_at?: string
          sent_to?: string | null
          severity?: string
          title?: string
        }
        Relationships: []
      }
      help_tutorials: {
        Row: {
          created_at: string
          description: string | null
          id: string
          page_key: string
          sort_order: number
          title: string
          updated_at: string
          youtube_url: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          page_key: string
          sort_order?: number
          title: string
          updated_at?: string
          youtube_url: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          page_key?: string
          sort_order?: number
          title?: string
          updated_at?: string
          youtube_url?: string
        }
        Relationships: []
      }
      instagram_dm_log: {
        Row: {
          channel: string | null
          comment_id: string | null
          created_at: string
          dm_type: string
          error: string | null
          id: number
          instagram_user_id: string | null
          message: string | null
          order_id: number | null
          resent_at: string | null
          status: string
          tenant_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          channel?: string | null
          comment_id?: string | null
          created_at?: string
          dm_type: string
          error?: string | null
          id?: never
          instagram_user_id?: string | null
          message?: string | null
          order_id?: number | null
          resent_at?: string | null
          status: string
          tenant_id: string
          username?: string | null
        }
        Update: {
          channel?: string | null
          comment_id?: string | null
          created_at?: string
          dm_type?: string
          error?: string | null
          id?: never
          instagram_user_id?: string | null
          message?: string | null
          order_id?: number | null
          resent_at?: string | null
          status?: string
          tenant_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instagram_dm_log_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_dm_log_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_live_comments: {
        Row: {
          comment_id: string | null
          comment_status: string | null
          comment_text: string
          created_at: string | null
          id: string
          instagram_user_id: string
          is_live: boolean | null
          matched_qty: number | null
          media_id: string | null
          order_id: number | null
          product_code: string | null
          product_found: boolean | null
          tenant_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          comment_id?: string | null
          comment_status?: string | null
          comment_text: string
          created_at?: string | null
          id?: string
          instagram_user_id: string
          is_live?: boolean | null
          matched_qty?: number | null
          media_id?: string | null
          order_id?: number | null
          product_code?: string | null
          product_found?: boolean | null
          tenant_id: string
          username?: string | null
        }
        Update: {
          comment_id?: string | null
          comment_status?: string | null
          comment_text?: string
          created_at?: string | null
          id?: string
          instagram_user_id?: string
          is_live?: boolean | null
          matched_qty?: number | null
          media_id?: string | null
          order_id?: number | null
          product_code?: string | null
          product_found?: boolean | null
          tenant_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instagram_live_comments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_live_comments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_live_reports: {
        Row: {
          created_at: string
          ended_at: string | null
          id: string
          media_id: string
          started_at: string | null
          summary: NonNullable<Json>
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ended_at?: string | null
          id?: string
          media_id: string
          started_at?: string | null
          summary: NonNullable<Json>
          tenant_id: string
        }
        Update: {
          created_at?: string
          ended_at?: string | null
          id?: string
          media_id?: string
          started_at?: string | null
          summary?: NonNullable<Json>
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "instagram_live_reports_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_live_reports_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_live_sessions: {
        Row: {
          ended_at: string | null
          id: string
          live_mode: string
          media_id: string | null
          showing_product_id: number | null
          showing_since: string | null
          started_at: string
          status: string
          tenant_id: string
          title: string | null
        }
        ComputedFields: never
        Insert: {
          ended_at?: string | null
          id?: string
          live_mode?: string
          media_id?: string | null
          showing_product_id?: number | null
          showing_since?: string | null
          started_at?: string
          status?: string
          tenant_id: string
          title?: string | null
        }
        Update: {
          ended_at?: string | null
          id?: string
          live_mode?: string
          media_id?: string | null
          showing_product_id?: number | null
          showing_since?: string | null
          started_at?: string
          status?: string
          tenant_id?: string
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instagram_live_sessions_showing_product_id_fkey"
            columns: ["showing_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_live_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_live_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_lives: {
        Row: {
          comments_count_api: number | null
          created_at: string
          ended_at: string | null
          id: string
          last_seen_at: string
          media_id: string
          permalink: string | null
          started_at: string
          status: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          comments_count_api?: number | null
          created_at?: string
          ended_at?: string | null
          id?: string
          last_seen_at?: string
          media_id: string
          permalink?: string | null
          started_at?: string
          status?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          comments_count_api?: number | null
          created_at?: string
          ended_at?: string | null
          id?: string
          last_seen_at?: string
          media_id?: string
          permalink?: string | null
          started_at?: string
          status?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      instagram_sale_bags: {
        Row: {
          cart_id: number | null
          created_at: string
          customer_phone: string | null
          id: string
          instagram_user_id: string
          items_count: number
          last_comment_at: string
          last_dm_at: string | null
          last_error: string | null
          last_sent_signature: string | null
          link_sent_at: string | null
          live_session_id: string | null
          media_id: string | null
          order_id: number | null
          reserved_until: string | null
          send_after: string | null
          sending_at: string | null
          source: string
          status: string
          tenant_id: string
          total_amount: number
          updated_at: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          cart_id?: number | null
          created_at?: string
          customer_phone?: string | null
          id?: string
          instagram_user_id: string
          items_count?: number
          last_comment_at?: string
          last_dm_at?: string | null
          last_error?: string | null
          last_sent_signature?: string | null
          link_sent_at?: string | null
          live_session_id?: string | null
          media_id?: string | null
          order_id?: number | null
          reserved_until?: string | null
          send_after?: string | null
          sending_at?: string | null
          source: string
          status?: string
          tenant_id: string
          total_amount?: number
          updated_at?: string
          username?: string | null
        }
        Update: {
          cart_id?: number | null
          created_at?: string
          customer_phone?: string | null
          id?: string
          instagram_user_id?: string
          items_count?: number
          last_comment_at?: string
          last_dm_at?: string | null
          last_error?: string | null
          last_sent_signature?: string | null
          link_sent_at?: string | null
          live_session_id?: string | null
          media_id?: string | null
          order_id?: number | null
          reserved_until?: string | null
          send_after?: string | null
          sending_at?: string | null
          source?: string
          status?: string
          tenant_id?: string
          total_amount?: number
          updated_at?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instagram_sale_bags_live_session_id_fkey"
            columns: ["live_session_id"]
            isOneToOne: false
            referencedRelation: "instagram_live_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_sale_bags_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_sale_bags_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_sale_posts: {
        Row: {
          accepted_codes: string[] | null
          created_at: string
          ends_at: string | null
          id: string
          is_active: boolean
          media_id: string
          media_kind: string | null
          permalink: string | null
          tenant_id: string
          title: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_codes?: string[] | null
          created_at?: string
          ends_at?: string | null
          id?: string
          is_active?: boolean
          media_id: string
          media_kind?: string | null
          permalink?: string | null
          tenant_id: string
          title?: string | null
        }
        Update: {
          accepted_codes?: string[] | null
          created_at?: string
          ends_at?: string | null
          id?: string
          is_active?: boolean
          media_id?: string
          media_kind?: string | null
          permalink?: string | null
          tenant_id?: string
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instagram_sale_posts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_sale_posts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_sales_settings: {
        Row: {
          ignored_usernames: string[]
          live_mode: string
          msg_ask_phone: string | null
          msg_payment_link: string | null
          post_send_delay_minutes: number
          reservation_enabled: boolean
          reservation_minutes: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ignored_usernames?: string[]
          live_mode?: string
          msg_ask_phone?: string | null
          msg_payment_link?: string | null
          post_send_delay_minutes?: number
          reservation_enabled?: boolean
          reservation_minutes?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          ignored_usernames?: string[]
          live_mode?: string
          msg_ask_phone?: string | null
          msg_payment_link?: string | null
          post_send_delay_minutes?: number
          reservation_enabled?: boolean
          reservation_minutes?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "instagram_sales_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_sales_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_waitlist: {
        Row: {
          comment_id: string | null
          created_at: string
          id: string
          instagram_user_id: string
          live_session_id: string | null
          product_code: string | null
          product_id: number
          qty: number
          status: string
          tenant_id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          comment_id?: string | null
          created_at?: string
          id?: string
          instagram_user_id: string
          live_session_id?: string | null
          product_code?: string | null
          product_id: number
          qty?: number
          status?: string
          tenant_id: string
          username?: string | null
        }
        Update: {
          comment_id?: string | null
          created_at?: string
          id?: string
          instagram_user_id?: string
          live_session_id?: string | null
          product_code?: string | null
          product_id?: number
          qty?: number
          status?: string
          tenant_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instagram_waitlist_live_session_id_fkey"
            columns: ["live_session_id"]
            isOneToOne: false
            referencedRelation: "instagram_live_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_waitlist_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_waitlist_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instagram_waitlist_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_asaas: {
        Row: {
          api_key: string | null
          created_at: string
          environment: string
          id: string
          is_active: boolean
          tenant_id: string
          updated_at: string
          webhook_token: string | null
        }
        ComputedFields: never
        Insert: {
          api_key?: string | null
          created_at?: string
          environment?: string
          id?: string
          is_active?: boolean
          tenant_id: string
          updated_at?: string
          webhook_token?: string | null
        }
        Update: {
          api_key?: string | null
          created_at?: string
          environment?: string
          id?: string
          is_active?: boolean
          tenant_id?: string
          updated_at?: string
          webhook_token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_asaas_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_asaas_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_auto_pauses: {
        Row: {
          id: number
          linha_id: string
          motivo: string
          paused_at: string
          resultado: string | null
          resumed_at: string | null
          tabela: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          linha_id: string
          motivo: string
          paused_at?: string
          resultado?: string | null
          resumed_at?: string | null
          tabela: string
          tenant_id: string
        }
        Update: {
          id?: number
          linha_id?: string
          motivo?: string
          paused_at?: string
          resultado?: string | null
          resumed_at?: string | null
          tabela?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_auto_pauses_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_auto_pauses_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_bagy: {
        Row: {
          access_token: string | null
          created_at: string
          id: string
          is_active: boolean
          last_sync_at: string | null
          sync_orders_out: boolean
          sync_stock: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          last_sync_at?: string | null
          sync_orders_out?: boolean
          sync_stock?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          last_sync_at?: string | null
          sync_orders_out?: boolean
          sync_stock?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_bagy_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_bagy_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_bling: {
        Row: {
          access_token: string | null
          app_mode: string
          bling_company_id: string | null
          bling_deposit_id: number | null
          bling_deposit_name: string | null
          bling_store_id: number | null
          bling_store_name: string | null
          client_id: string | null
          client_secret: string | null
          created_at: string
          default_cfop_other_state: string | null
          default_cfop_same_state: string | null
          default_icms_origem: string | null
          default_icms_situacao: string | null
          default_ipi: number | null
          default_ncm: string | null
          default_pis_cofins: string | null
          default_unit: string | null
          environment: string
          id: string
          is_active: boolean
          last_sync_at: string | null
          refresh_token: string | null
          send_orders_attended: boolean
          store_state: string | null
          sync_ecommerce: boolean
          sync_invoices: boolean
          sync_logistics: boolean
          sync_marketplaces: boolean
          sync_orders: boolean
          sync_products: boolean
          sync_stock: boolean
          tenant_id: string
          token_expires_at: string | null
          updated_at: string
          webhook_secret: string | null
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          app_mode?: string
          bling_company_id?: string | null
          bling_deposit_id?: number | null
          bling_deposit_name?: string | null
          bling_store_id?: number | null
          bling_store_name?: string | null
          client_id?: string | null
          client_secret?: string | null
          created_at?: string
          default_cfop_other_state?: string | null
          default_cfop_same_state?: string | null
          default_icms_origem?: string | null
          default_icms_situacao?: string | null
          default_ipi?: number | null
          default_ncm?: string | null
          default_pis_cofins?: string | null
          default_unit?: string | null
          environment?: string
          id?: string
          is_active?: boolean
          last_sync_at?: string | null
          refresh_token?: string | null
          send_orders_attended?: boolean
          store_state?: string | null
          sync_ecommerce?: boolean
          sync_invoices?: boolean
          sync_logistics?: boolean
          sync_marketplaces?: boolean
          sync_orders?: boolean
          sync_products?: boolean
          sync_stock?: boolean
          tenant_id: string
          token_expires_at?: string | null
          updated_at?: string
          webhook_secret?: string | null
        }
        Update: {
          access_token?: string | null
          app_mode?: string
          bling_company_id?: string | null
          bling_deposit_id?: number | null
          bling_deposit_name?: string | null
          bling_store_id?: number | null
          bling_store_name?: string | null
          client_id?: string | null
          client_secret?: string | null
          created_at?: string
          default_cfop_other_state?: string | null
          default_cfop_same_state?: string | null
          default_icms_origem?: string | null
          default_icms_situacao?: string | null
          default_ipi?: number | null
          default_ncm?: string | null
          default_pis_cofins?: string | null
          default_unit?: string | null
          environment?: string
          id?: string
          is_active?: boolean
          last_sync_at?: string | null
          refresh_token?: string | null
          send_orders_attended?: boolean
          store_state?: string | null
          sync_ecommerce?: boolean
          sync_invoices?: boolean
          sync_logistics?: boolean
          sync_marketplaces?: boolean
          sync_orders?: boolean
          sync_products?: boolean
          sync_stock?: boolean
          tenant_id?: string
          token_expires_at?: string | null
          updated_at?: string
          webhook_secret?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_bling_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_bling_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_infinitepay: {
        Row: {
          created_at: string
          enable_credit_card: boolean
          enable_pix: boolean
          environment: string
          handle: string | null
          id: string
          is_active: boolean
          pix_discount_percent: number | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enable_credit_card?: boolean
          enable_pix?: boolean
          environment?: string
          handle?: string | null
          id?: string
          is_active?: boolean
          pix_discount_percent?: number | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          enable_credit_card?: boolean
          enable_pix?: boolean
          environment?: string
          handle?: string | null
          id?: string
          is_active?: boolean
          pix_discount_percent?: number | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      integration_instagram: {
        Row: {
          access_token: string | null
          auto_reply_added: boolean
          auto_reply_added_text: string | null
          auto_reply_out_of_stock: boolean
          auto_reply_out_of_stock_text: string | null
          created_at: string
          environment: string
          id: string
          instagram_account_id: string | null
          instagram_username: string | null
          is_active: boolean
          orders_paused: boolean
          orders_paused_at: string | null
          page_access_token: string | null
          page_id: string | null
          profile_picture_url: string | null
          send_cadastro_dm: boolean
          tenant_id: string
          token_expires_at: string | null
          token_last_error: string | null
          token_refreshed_at: string | null
          updated_at: string
          webhook_verify_token: string | null
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          auto_reply_added?: boolean
          auto_reply_added_text?: string | null
          auto_reply_out_of_stock?: boolean
          auto_reply_out_of_stock_text?: string | null
          created_at?: string
          environment?: string
          id?: string
          instagram_account_id?: string | null
          instagram_username?: string | null
          is_active?: boolean
          orders_paused?: boolean
          orders_paused_at?: string | null
          page_access_token?: string | null
          page_id?: string | null
          profile_picture_url?: string | null
          send_cadastro_dm?: boolean
          tenant_id: string
          token_expires_at?: string | null
          token_last_error?: string | null
          token_refreshed_at?: string | null
          updated_at?: string
          webhook_verify_token?: string | null
        }
        Update: {
          access_token?: string | null
          auto_reply_added?: boolean
          auto_reply_added_text?: string | null
          auto_reply_out_of_stock?: boolean
          auto_reply_out_of_stock_text?: string | null
          created_at?: string
          environment?: string
          id?: string
          instagram_account_id?: string | null
          instagram_username?: string | null
          is_active?: boolean
          orders_paused?: boolean
          orders_paused_at?: string | null
          page_access_token?: string | null
          page_id?: string | null
          profile_picture_url?: string | null
          send_cadastro_dm?: boolean
          tenant_id?: string
          token_expires_at?: string | null
          token_last_error?: string | null
          token_refreshed_at?: string | null
          updated_at?: string
          webhook_verify_token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_instagram_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_instagram_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_manychat: {
        Row: {
          api_key: string | null
          bot_id: string | null
          created_at: string
          environment: string
          id: string
          is_active: boolean
          tenant_id: string
          updated_at: string
          webhook_secret: string | null
        }
        ComputedFields: never
        Insert: {
          api_key?: string | null
          bot_id?: string | null
          created_at?: string
          environment?: string
          id?: string
          is_active?: boolean
          tenant_id: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Update: {
          api_key?: string | null
          bot_id?: string | null
          created_at?: string
          environment?: string
          id?: string
          is_active?: boolean
          tenant_id?: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_manychat_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_manychat_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_mp: {
        Row: {
          access_token: string | null
          client_id: string | null
          client_secret: string | null
          connected_via: string
          created_at: string
          enable_credit_card: boolean
          enable_pix: boolean
          environment: string
          id: string
          is_active: boolean
          oauth_account_id: string | null
          oauth_connected_at: string | null
          oauth_last_error: string | null
          oauth_last_refresh_at: string | null
          oauth_status: string | null
          pix_discount_percent: number | null
          public_key: string | null
          refresh_token: string | null
          tenant_id: string
          token_expires_at: string | null
          updated_at: string
          webhook_secret: string | null
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          client_id?: string | null
          client_secret?: string | null
          connected_via?: string
          created_at?: string
          enable_credit_card?: boolean
          enable_pix?: boolean
          environment?: string
          id?: string
          is_active?: boolean
          oauth_account_id?: string | null
          oauth_connected_at?: string | null
          oauth_last_error?: string | null
          oauth_last_refresh_at?: string | null
          oauth_status?: string | null
          pix_discount_percent?: number | null
          public_key?: string | null
          refresh_token?: string | null
          tenant_id: string
          token_expires_at?: string | null
          updated_at?: string
          webhook_secret?: string | null
        }
        Update: {
          access_token?: string | null
          client_id?: string | null
          client_secret?: string | null
          connected_via?: string
          created_at?: string
          enable_credit_card?: boolean
          enable_pix?: boolean
          environment?: string
          id?: string
          is_active?: boolean
          oauth_account_id?: string | null
          oauth_connected_at?: string | null
          oauth_last_error?: string | null
          oauth_last_refresh_at?: string | null
          oauth_status?: string | null
          pix_discount_percent?: number | null
          public_key?: string | null
          refresh_token?: string | null
          tenant_id?: string
          token_expires_at?: string | null
          updated_at?: string
          webhook_secret?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_mp_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_mp_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_olist: {
        Row: {
          access_token: string | null
          api_v2_token: string | null
          authorized_at: string | null
          auto_create_products: boolean
          auto_send: boolean
          catalog_sync: Json | null
          catalog_sync_last_at: string | null
          catalog_sync_lock_at: string | null
          catalog_sync_running: boolean
          client_id: string | null
          client_secret: string | null
          created_at: string
          deposit_id: number | null
          deposit_name: string | null
          extra_deposit_ids: number[]
          first_failure_at: string | null
          id: string
          invoice_model: number
          is_active: boolean
          issue_invoice: boolean
          last_catalog_sync_at: string | null
          last_error: string | null
          last_refresh_at: string | null
          last_stock_sync_at: string | null
          next_refresh_at: string | null
          oauth_state: string | null
          oauth_state_expires_at: string | null
          order_situacao: number
          orders_last_sweep_at: string | null
          payment_map: NonNullable<Json>
          refresh_failures: number
          refresh_token: string | null
          refreshing_at: string | null
          send_from: string | null
          send_orders: boolean
          shipping_catalog: NonNullable<Json>
          shipping_default: Json | null
          shipping_map: NonNullable<Json>
          status: string
          sync_tracking: boolean
          tenant_id: string
          token_expires_at: string | null
          update_contacts: boolean
          updated_at: string
          use_multiempresa: boolean
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          api_v2_token?: string | null
          authorized_at?: string | null
          auto_create_products?: boolean
          auto_send?: boolean
          catalog_sync?: Json | null
          catalog_sync_last_at?: string | null
          catalog_sync_lock_at?: string | null
          catalog_sync_running?: boolean
          client_id?: string | null
          client_secret?: string | null
          created_at?: string
          deposit_id?: number | null
          deposit_name?: string | null
          extra_deposit_ids?: number[]
          first_failure_at?: string | null
          id?: string
          invoice_model?: number
          is_active?: boolean
          issue_invoice?: boolean
          last_catalog_sync_at?: string | null
          last_error?: string | null
          last_refresh_at?: string | null
          last_stock_sync_at?: string | null
          next_refresh_at?: string | null
          oauth_state?: string | null
          oauth_state_expires_at?: string | null
          order_situacao?: number
          orders_last_sweep_at?: string | null
          payment_map?: NonNullable<Json>
          refresh_failures?: number
          refresh_token?: string | null
          refreshing_at?: string | null
          send_from?: string | null
          send_orders?: boolean
          shipping_catalog?: NonNullable<Json>
          shipping_default?: Json | null
          shipping_map?: NonNullable<Json>
          status?: string
          sync_tracking?: boolean
          tenant_id: string
          token_expires_at?: string | null
          update_contacts?: boolean
          updated_at?: string
          use_multiempresa?: boolean
        }
        Update: {
          access_token?: string | null
          api_v2_token?: string | null
          authorized_at?: string | null
          auto_create_products?: boolean
          auto_send?: boolean
          catalog_sync?: Json | null
          catalog_sync_last_at?: string | null
          catalog_sync_lock_at?: string | null
          catalog_sync_running?: boolean
          client_id?: string | null
          client_secret?: string | null
          created_at?: string
          deposit_id?: number | null
          deposit_name?: string | null
          extra_deposit_ids?: number[]
          first_failure_at?: string | null
          id?: string
          invoice_model?: number
          is_active?: boolean
          issue_invoice?: boolean
          last_catalog_sync_at?: string | null
          last_error?: string | null
          last_refresh_at?: string | null
          last_stock_sync_at?: string | null
          next_refresh_at?: string | null
          oauth_state?: string | null
          oauth_state_expires_at?: string | null
          order_situacao?: number
          orders_last_sweep_at?: string | null
          payment_map?: NonNullable<Json>
          refresh_failures?: number
          refresh_token?: string | null
          refreshing_at?: string | null
          send_from?: string | null
          send_orders?: boolean
          shipping_catalog?: NonNullable<Json>
          shipping_default?: Json | null
          shipping_map?: NonNullable<Json>
          status?: string
          sync_tracking?: boolean
          tenant_id?: string
          token_expires_at?: string | null
          update_contacts?: boolean
          updated_at?: string
          use_multiempresa?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "integration_olist_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_olist_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_omie: {
        Row: {
          app_key: string | null
          app_secret: string | null
          created_at: string
          environment: string
          id: string
          is_active: boolean
          last_sync_at: string | null
          omie_empresa_id: number | null
          omie_empresa_nome: string | null
          sync_invoices: boolean
          sync_orders: boolean
          sync_products: boolean
          sync_stock: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          app_key?: string | null
          app_secret?: string | null
          created_at?: string
          environment?: string
          id?: string
          is_active?: boolean
          last_sync_at?: string | null
          omie_empresa_id?: number | null
          omie_empresa_nome?: string | null
          sync_invoices?: boolean
          sync_orders?: boolean
          sync_products?: boolean
          sync_stock?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          app_key?: string | null
          app_secret?: string | null
          created_at?: string
          environment?: string
          id?: string
          is_active?: boolean
          last_sync_at?: string | null
          omie_empresa_id?: number | null
          omie_empresa_nome?: string | null
          sync_invoices?: boolean
          sync_orders?: boolean
          sync_products?: boolean
          sync_stock?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_omie_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_omie_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_pagarme: {
        Row: {
          api_key: string | null
          created_at: string
          enable_credit_card: boolean
          enable_pix: boolean
          encryption_key: string | null
          environment: string
          id: string
          is_active: boolean
          max_installments: number
          max_installments_without_interest: number | null
          min_installment_value: number | null
          pix_discount_percent: number | null
          public_key: string | null
          tenant_id: string
          updated_at: string
          webhook_secret: string | null
        }
        ComputedFields: never
        Insert: {
          api_key?: string | null
          created_at?: string
          enable_credit_card?: boolean
          enable_pix?: boolean
          encryption_key?: string | null
          environment?: string
          id?: string
          is_active?: boolean
          max_installments?: number
          max_installments_without_interest?: number | null
          min_installment_value?: number | null
          pix_discount_percent?: number | null
          public_key?: string | null
          tenant_id: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Update: {
          api_key?: string | null
          created_at?: string
          enable_credit_card?: boolean
          enable_pix?: boolean
          encryption_key?: string | null
          environment?: string
          id?: string
          is_active?: boolean
          max_installments?: number
          max_installments_without_interest?: number | null
          min_installment_value?: number | null
          pix_discount_percent?: number | null
          public_key?: string | null
          tenant_id?: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_pagarme_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_pagarme_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_whatsapp: {
        Row: {
          api_url: string | null
          blocked_customer_template: string | null
          confirmation_timeout_minutes: number | null
          connected_phone: string | null
          consent_protection_enabled: boolean | null
          created_at: string | null
          id: string
          instance_name: string
          is_active: boolean
          item_added_button_enabled: boolean
          item_added_button_label: string
          item_added_button_url: string | null
          item_added_confirmation_template: string | null
          last_status_check: string | null
          provider: string | null
          send_item_added_msg: boolean
          send_out_of_stock_msg: boolean
          send_paid_order_msg: boolean
          send_product_canceled_msg: boolean
          template_item_added: string | null
          tenant_id: string
          uazapi_admin_token: string | null
          uazapi_token: string | null
          uazapi_url: string | null
          updated_at: string | null
          webhook_secret: string
          zapi_client_token: string | null
          zapi_instance_id: string | null
          zapi_token: string | null
        }
        ComputedFields: never
        Insert: {
          api_url?: string | null
          blocked_customer_template?: string | null
          confirmation_timeout_minutes?: number | null
          connected_phone?: string | null
          consent_protection_enabled?: boolean | null
          created_at?: string | null
          id?: string
          instance_name: string
          is_active?: boolean
          item_added_button_enabled?: boolean
          item_added_button_label?: string
          item_added_button_url?: string | null
          item_added_confirmation_template?: string | null
          last_status_check?: string | null
          provider?: string | null
          send_item_added_msg?: boolean
          send_out_of_stock_msg?: boolean
          send_paid_order_msg?: boolean
          send_product_canceled_msg?: boolean
          template_item_added?: string | null
          tenant_id: string
          uazapi_admin_token?: string | null
          uazapi_token?: string | null
          uazapi_url?: string | null
          updated_at?: string | null
          webhook_secret: string
          zapi_client_token?: string | null
          zapi_instance_id?: string | null
          zapi_token?: string | null
        }
        Update: {
          api_url?: string | null
          blocked_customer_template?: string | null
          confirmation_timeout_minutes?: number | null
          connected_phone?: string | null
          consent_protection_enabled?: boolean | null
          created_at?: string | null
          id?: string
          instance_name?: string
          is_active?: boolean
          item_added_button_enabled?: boolean
          item_added_button_label?: string
          item_added_button_url?: string | null
          item_added_confirmation_template?: string | null
          last_status_check?: string | null
          provider?: string | null
          send_item_added_msg?: boolean
          send_out_of_stock_msg?: boolean
          send_paid_order_msg?: boolean
          send_product_canceled_msg?: boolean
          template_item_added?: string | null
          tenant_id?: string
          uazapi_admin_token?: string | null
          uazapi_token?: string | null
          uazapi_url?: string | null
          updated_at?: string | null
          webhook_secret?: string
          zapi_client_token?: string | null
          zapi_instance_id?: string | null
          zapi_token?: string | null
        }
        Relationships: []
      }
      integration_whatsapp_official: {
        Row: {
          access_token: string
          app_id: string | null
          business_account_status: string | null
          created_at: string
          display_phone_number: string | null
          id: string
          is_active: boolean
          phone_number_id: string
          tenant_id: string
          updated_at: string
          verified_name: string | null
          waba_id: string
          webhook_verify_token: string
        }
        ComputedFields: never
        Insert: {
          access_token: string
          app_id?: string | null
          business_account_status?: string | null
          created_at?: string
          display_phone_number?: string | null
          id?: string
          is_active?: boolean
          phone_number_id: string
          tenant_id: string
          updated_at?: string
          verified_name?: string | null
          waba_id: string
          webhook_verify_token?: string
        }
        Update: {
          access_token?: string
          app_id?: string | null
          business_account_status?: string | null
          created_at?: string
          display_phone_number?: string | null
          id?: string
          is_active?: boolean
          phone_number_id?: string
          tenant_id?: string
          updated_at?: string
          verified_name?: string | null
          waba_id?: string
          webhook_verify_token?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_whatsapp_official_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_whatsapp_official_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      internal_call_audit: {
        Row: {
          allowed: boolean
          caller: string
          created_at: string
          fn: string
          id: number
          origin: string | null
          user_agent: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          allowed: boolean
          caller: string
          created_at?: string
          fn: string
          id?: number
          origin?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          allowed?: boolean
          caller?: string
          created_at?: string
          fn?: string
          id?: number
          origin?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      item_added_cooldown: {
        Row: {
          due_at: string | null
          last_sent_at: string | null
          pending_body: Json | null
          pending_items: NonNullable<Json>
          phone_key: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          due_at?: string | null
          last_sent_at?: string | null
          pending_body?: Json | null
          pending_items?: NonNullable<Json>
          phone_key: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          due_at?: string | null
          last_sent_at?: string | null
          pending_body?: Json | null
          pending_items?: NonNullable<Json>
          phone_key?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "item_added_cooldown_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "item_added_cooldown_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      item_added_flush_slots: {
        Row: {
          last_flush_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          last_flush_at: string
          tenant_id: string
        }
        Update: {
          last_flush_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "item_added_flush_slots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "item_added_flush_slots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      knowledge_base: {
        Row: {
          category: string | null
          content: string | null
          created_at: string | null
          file_name: string | null
          file_size: number | null
          file_type: string | null
          file_url: string | null
          id: string
          is_active: boolean | null
          tags: string[] | null
          tenant_id: string
          title: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          content?: string | null
          created_at?: string | null
          file_name?: string | null
          file_size?: number | null
          file_type?: string | null
          file_url?: string | null
          id?: string
          is_active?: boolean | null
          tags?: string[] | null
          tenant_id: string
          title: string
          updated_at?: string | null
        }
        Update: {
          category?: string | null
          content?: string | null
          created_at?: string | null
          file_name?: string | null
          file_size?: number | null
          file_type?: string | null
          file_url?: string | null
          id?: string
          is_active?: boolean | null
          tags?: string[] | null
          tenant_id?: string
          title?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "knowledge_base_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "knowledge_base_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_badges: {
        Row: {
          color: string
          created_at: string
          id: string
          name: string
          sort: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          color?: string
          created_at?: string
          id?: string
          name: string
          sort?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          name?: string
          sort?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_badges_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_badges_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_cart_reservations: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          product_id: number
          qty: number
          session_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          product_id: number
          qty: number
          session_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          product_id?: number
          qty?: number
          session_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_cart_reservations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_cart_reservations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_flash_offers: {
        Row: {
          affiliate_id: string | null
          created_at: string
          ends_at: string
          flash_price: number
          id: string
          product_id: number
          starts_at: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          affiliate_id?: string | null
          created_at?: string
          ends_at: string
          flash_price: number
          id?: string
          product_id: number
          starts_at?: string
          status?: string
          tenant_id: string
        }
        Update: {
          affiliate_id?: string | null
          created_at?: string
          ends_at?: string
          flash_price?: number
          id?: string
          product_id?: number
          starts_at?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_flash_offers_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "affiliates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_flash_offers_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_flash_offers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_flash_offers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_kit_products: {
        Row: {
          created_at: string
          kit_id: string
          product_id: number
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          kit_id: string
          product_id: number
          tenant_id: string
        }
        Update: {
          created_at?: string
          kit_id?: string
          product_id?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_kit_products_kit_id_fkey"
            columns: ["kit_id"]
            isOneToOne: false
            referencedRelation: "live_kits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_kit_products_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_kit_products_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_kits: {
        Row: {
          all_products: boolean
          created_at: string
          id: string
          is_active: boolean
          name: string
          pieces: number
          price: number
          sort: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          all_products?: boolean
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          pieces: number
          price: number
          sort?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          all_products?: boolean
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          pieces?: number
          price?: number
          sort?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_kits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_kits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_leads: {
        Row: {
          consent_at: string
          consent_version: string
          created_at: string
          email: string
          id: string
          ip_hash: string | null
          lucky_number: number | null
          name: string
          phone: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          consent_at?: string
          consent_version?: string
          created_at?: string
          email: string
          id?: string
          ip_hash?: string | null
          lucky_number?: number | null
          name: string
          phone: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          consent_at?: string
          consent_version?: string
          created_at?: string
          email?: string
          id?: string
          ip_hash?: string | null
          lucky_number?: number | null
          name?: string
          phone?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_leads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_leads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_product_badges: {
        Row: {
          badge_id: string
          created_at: string
          product_id: number
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          badge_id: string
          created_at?: string
          product_id: number
          tenant_id: string
        }
        Update: {
          badge_id?: string
          created_at?: string
          product_id?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_product_badges_badge_id_fkey"
            columns: ["badge_id"]
            isOneToOne: false
            referencedRelation: "live_badges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_product_badges_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_product_badges_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_roulette_prizes: {
        Row: {
          awarded_count: number
          created_at: string
          id: string
          is_active: boolean
          name: string
          quantity: number | null
          sort: number
          tenant_id: string
          updated_at: string
          weight: number
        }
        ComputedFields: never
        Insert: {
          awarded_count?: number
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          quantity?: number | null
          sort?: number
          tenant_id: string
          updated_at?: string
          weight?: number
        }
        Update: {
          awarded_count?: number
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          quantity?: number | null
          sort?: number
          tenant_id?: string
          updated_at?: string
          weight?: number
        }
        Relationships: [
          {
            foreignKeyName: "live_roulette_prizes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_roulette_prizes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_roulette_results: {
        Row: {
          created_at: string
          id: string
          order_id: number
          prize_id: string | null
          prize_name: string
          spin_index: number
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          order_id: number
          prize_id?: string | null
          prize_name: string
          spin_index: number
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          order_id?: number
          prize_id?: string | null
          prize_name?: string
          spin_index?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_roulette_results_prize_id_fkey"
            columns: ["prize_id"]
            isOneToOne: false
            referencedRelation: "live_roulette_prizes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_roulette_results_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_roulette_results_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_shop_settings: {
        Row: {
          features: NonNullable<Json>
          showing_product_id: number | null
          showing_since: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          features?: NonNullable<Json>
          showing_product_id?: number | null
          showing_since?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          features?: NonNullable<Json>
          showing_product_id?: number | null
          showing_since?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_shop_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_shop_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      live_shop_whatsapp: {
        Row: {
          content: string | null
          id: string
          is_active: boolean
          message_type: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          id?: string
          is_active?: boolean
          message_type: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          content?: string | null
          id?: string
          is_active?: boolean
          message_type?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "live_shop_whatsapp_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "live_shop_whatsapp_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      login_rate_limits: {
        Row: {
          blocked_until: string | null
          email: string
          failed_attempts: number
          first_failed_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          blocked_until?: string | null
          email: string
          failed_attempts?: number
          first_failed_at?: string | null
          updated_at?: string
        }
        Update: {
          blocked_until?: string | null
          email?: string
          failed_attempts?: number
          first_failed_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      mkt_mm: {
        Row: {
          created_at: string | null
          field1: string | null
          field2: string | null
          field3: string | null
          id: number
          is_cancelled: boolean | null
          last_message_status: string | null
          last_response_at: string | null
          last_sent_at: string | null
          name: string | null
          phone: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          field1?: string | null
          field2?: string | null
          field3?: string | null
          id?: number
          is_cancelled?: boolean | null
          last_message_status?: string | null
          last_response_at?: string | null
          last_sent_at?: string | null
          name?: string | null
          phone: string
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          field1?: string | null
          field2?: string | null
          field3?: string | null
          id?: number
          is_cancelled?: boolean | null
          last_message_status?: string | null
          last_response_at?: string | null
          last_sent_at?: string | null
          name?: string | null
          phone?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      olist_catalog: {
        Row: {
          nome: string
          olist_id: number
          preco: number
          preco_promocional: number
          saldo: number
          sku: string
          synced_at: string
          tenant_id: string
          tipo: string
          variacao: string
        }
        ComputedFields: never
        Insert: {
          nome?: string
          olist_id: number
          preco?: number
          preco_promocional?: number
          saldo?: number
          sku?: string
          synced_at?: string
          tenant_id: string
          tipo?: string
          variacao?: string
        }
        Update: {
          nome?: string
          olist_id?: number
          preco?: number
          preco_promocional?: number
          saldo?: number
          sku?: string
          synced_at?: string
          tenant_id?: string
          tipo?: string
          variacao?: string
        }
        Relationships: [
          {
            foreignKeyName: "olist_catalog_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "olist_catalog_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          affiliate_commission_amount: number | null
          affiliate_commission_percent: number | null
          affiliate_id: string | null
          affiliate_paid_at: string | null
          bagy_order_id: number | null
          bagy_stock_restored_at: string | null
          bling_order_id: number | null
          bling_sync_status: string | null
          cart_id: number | null
          coupon_code: string | null
          coupon_discount: number | null
          created_at: string | null
          customer_cep: string | null
          customer_city: string | null
          customer_complement: string | null
          customer_name: string | null
          customer_neighborhood: string | null
          customer_number: string | null
          customer_phone: string
          customer_state: string | null
          customer_street: string | null
          event_date: string
          event_type: string
          gift_name: string | null
          group_name: string | null
          id: number
          is_cancelled: boolean | null
          is_paid: boolean
          item_added_delivered: boolean | null
          item_added_message_sent: boolean | null
          melhor_envio_shipment_id: string | null
          melhor_envio_tracking_code: string | null
          observation: string | null
          olist_attempts: number
          olist_invoice_error: string | null
          olist_invoice_id: number | null
          olist_invoice_status: string | null
          olist_last_attempt_at: string | null
          olist_order_id: number | null
          olist_order_number: string | null
          olist_resend_count: number
          olist_sync_error: string | null
          olist_sync_status: string | null
          omie_order_id: number | null
          omie_sync_status: string | null
          order_status: string | null
          paid_at: string | null
          payment_confirmation_delivered: boolean | null
          payment_confirmation_sent: boolean | null
          payment_installments: number | null
          payment_link: string | null
          payment_method: string | null
          printed: boolean | null
          shipped_at: string | null
          shipping_provider: string | null
          shipping_service_id: number | null
          skip_paid_message: boolean | null
          source: string | null
          stock_restored: boolean
          tenant_id: string
          total_amount: number
          tracking_posted: boolean
          tracking_updated_at: string | null
          unique_order_id: string | null
          whatsapp_group_name: string | null
        }
        ComputedFields: never
        Insert: {
          affiliate_commission_amount?: number | null
          affiliate_commission_percent?: number | null
          affiliate_id?: string | null
          affiliate_paid_at?: string | null
          bagy_order_id?: number | null
          bagy_stock_restored_at?: string | null
          bling_order_id?: number | null
          bling_sync_status?: string | null
          cart_id?: number | null
          coupon_code?: string | null
          coupon_discount?: number | null
          created_at?: string | null
          customer_cep?: string | null
          customer_city?: string | null
          customer_complement?: string | null
          customer_name?: string | null
          customer_neighborhood?: string | null
          customer_number?: string | null
          customer_phone: string
          customer_state?: string | null
          customer_street?: string | null
          event_date: string
          event_type: string
          gift_name?: string | null
          group_name?: string | null
          id?: number
          is_cancelled?: boolean | null
          is_paid?: boolean
          item_added_delivered?: boolean | null
          item_added_message_sent?: boolean | null
          melhor_envio_shipment_id?: string | null
          melhor_envio_tracking_code?: string | null
          observation?: string | null
          olist_attempts?: number
          olist_invoice_error?: string | null
          olist_invoice_id?: number | null
          olist_invoice_status?: string | null
          olist_last_attempt_at?: string | null
          olist_order_id?: number | null
          olist_order_number?: string | null
          olist_resend_count?: number
          olist_sync_error?: string | null
          olist_sync_status?: string | null
          omie_order_id?: number | null
          omie_sync_status?: string | null
          order_status?: string | null
          paid_at?: string | null
          payment_confirmation_delivered?: boolean | null
          payment_confirmation_sent?: boolean | null
          payment_installments?: number | null
          payment_link?: string | null
          payment_method?: string | null
          printed?: boolean | null
          shipped_at?: string | null
          shipping_provider?: string | null
          shipping_service_id?: number | null
          skip_paid_message?: boolean | null
          source?: string | null
          stock_restored?: boolean
          tenant_id: string
          total_amount: number
          tracking_posted?: boolean
          tracking_updated_at?: string | null
          unique_order_id?: string | null
          whatsapp_group_name?: string | null
        }
        Update: {
          affiliate_commission_amount?: number | null
          affiliate_commission_percent?: number | null
          affiliate_id?: string | null
          affiliate_paid_at?: string | null
          bagy_order_id?: number | null
          bagy_stock_restored_at?: string | null
          bling_order_id?: number | null
          bling_sync_status?: string | null
          cart_id?: number | null
          coupon_code?: string | null
          coupon_discount?: number | null
          created_at?: string | null
          customer_cep?: string | null
          customer_city?: string | null
          customer_complement?: string | null
          customer_name?: string | null
          customer_neighborhood?: string | null
          customer_number?: string | null
          customer_phone?: string
          customer_state?: string | null
          customer_street?: string | null
          event_date?: string
          event_type?: string
          gift_name?: string | null
          group_name?: string | null
          id?: number
          is_cancelled?: boolean | null
          is_paid?: boolean
          item_added_delivered?: boolean | null
          item_added_message_sent?: boolean | null
          melhor_envio_shipment_id?: string | null
          melhor_envio_tracking_code?: string | null
          observation?: string | null
          olist_attempts?: number
          olist_invoice_error?: string | null
          olist_invoice_id?: number | null
          olist_invoice_status?: string | null
          olist_last_attempt_at?: string | null
          olist_order_id?: number | null
          olist_order_number?: string | null
          olist_resend_count?: number
          olist_sync_error?: string | null
          olist_sync_status?: string | null
          omie_order_id?: number | null
          omie_sync_status?: string | null
          order_status?: string | null
          paid_at?: string | null
          payment_confirmation_delivered?: boolean | null
          payment_confirmation_sent?: boolean | null
          payment_installments?: number | null
          payment_link?: string | null
          payment_method?: string | null
          printed?: boolean | null
          shipped_at?: string | null
          shipping_provider?: string | null
          shipping_service_id?: number | null
          skip_paid_message?: boolean | null
          source?: string | null
          stock_restored?: boolean
          tenant_id?: string
          total_amount?: number
          tracking_posted?: boolean
          tracking_updated_at?: string | null
          unique_order_id?: string | null
          whatsapp_group_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "affiliates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_cart_id_fkey"
            columns: ["cart_id"]
            isOneToOne: false
            referencedRelation: "carts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      pagarme_recurring_links: {
        Row: {
          created_at: string
          created_by: string
          cycles: number
          id: string
          name: string
          pagarme_link_id: string
          pagarme_plan_id: string
          price: number
          status: string
          url: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          cycles?: number
          id?: string
          name: string
          pagarme_link_id: string
          pagarme_plan_id: string
          price: number
          status?: string
          url: string
        }
        Update: {
          created_at?: string
          created_by?: string
          cycles?: number
          id?: string
          name?: string
          pagarme_link_id?: string
          pagarme_plan_id?: string
          price?: number
          status?: string
          url?: string
        }
        Relationships: []
      }
      payment_integrations: {
        Row: {
          access_token: string
          client_id: string | null
          client_secret: string | null
          created_at: string | null
          id: string
          is_active: boolean
          provider: string
          public_key: string | null
          tenant_id: string | null
          updated_at: string | null
          webhook_secret: string | null
        }
        ComputedFields: never
        Insert: {
          access_token: string
          client_id?: string | null
          client_secret?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean
          provider?: string
          public_key?: string | null
          tenant_id?: string | null
          updated_at?: string | null
          webhook_secret?: string | null
        }
        Update: {
          access_token?: string
          client_id?: string | null
          client_secret?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean
          provider?: string
          public_key?: string | null
          tenant_id?: string | null
          updated_at?: string | null
          webhook_secret?: string | null
        }
        Relationships: []
      }
      pending_message_confirmations: {
        Row: {
          checkout_url: string | null
          confirmation_type: string
          confirmed_at: string | null
          created_at: string | null
          customer_phone: string
          expires_at: string
          id: string
          metadata: Json | null
          order_id: number | null
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          checkout_url?: string | null
          confirmation_type?: string
          confirmed_at?: string | null
          created_at?: string | null
          customer_phone: string
          expires_at: string
          id?: string
          metadata?: Json | null
          order_id?: number | null
          status?: string
          tenant_id: string
        }
        Update: {
          checkout_url?: string | null
          confirmation_type?: string
          confirmed_at?: string | null
          created_at?: string | null
          customer_phone?: string
          expires_at?: string
          id?: string
          metadata?: Json | null
          order_id?: number | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pending_message_confirmations_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pending_message_confirmations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pending_message_confirmations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_fix_changes: {
        Row: {
          changed_at: string
          column_name: string
          id: string
          job_id: string | null
          new_value: string | null
          old_value: string | null
          row_pk: NonNullable<Json>
          table_name: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          column_name: string
          id?: string
          job_id?: string | null
          new_value?: string | null
          old_value?: string | null
          row_pk: NonNullable<Json>
          table_name: string
        }
        Update: {
          changed_at?: string
          column_name?: string
          id?: string
          job_id?: string | null
          new_value?: string | null
          old_value?: string | null
          row_pk?: NonNullable<Json>
          table_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "phone_fix_changes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "phone_fix_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_fix_jobs: {
        Row: {
          batch_size: number
          created_at: string
          created_by: string | null
          dry_run: boolean
          finished_at: string | null
          id: string
          last_error: string | null
          last_processed_id: string | null
          started_at: string | null
          status: string
          tenant_id: string | null
          total_changed: number
          total_scanned: number
        }
        ComputedFields: never
        Insert: {
          batch_size?: number
          created_at?: string
          created_by?: string | null
          dry_run?: boolean
          finished_at?: string | null
          id?: string
          last_error?: string | null
          last_processed_id?: string | null
          started_at?: string | null
          status?: string
          tenant_id?: string | null
          total_changed?: number
          total_scanned?: number
        }
        Update: {
          batch_size?: number
          created_at?: string
          created_by?: string | null
          dry_run?: boolean
          finished_at?: string | null
          id?: string
          last_error?: string | null
          last_processed_id?: string | null
          started_at?: string | null
          status?: string
          tenant_id?: string | null
          total_changed?: number
          total_scanned?: number
        }
        Relationships: []
      }
      platform_affiliate_clicks: {
        Row: {
          affiliate_id: string
          created_at: string
          id: string
          ip_hash: string | null
          landing_path: string | null
          referrer: string | null
          user_agent: string | null
          utm_campaign: string | null
          utm_medium: string | null
          utm_source: string | null
        }
        ComputedFields: never
        Insert: {
          affiliate_id: string
          created_at?: string
          id?: string
          ip_hash?: string | null
          landing_path?: string | null
          referrer?: string | null
          user_agent?: string | null
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
        }
        Update: {
          affiliate_id?: string
          created_at?: string
          id?: string
          ip_hash?: string | null
          landing_path?: string | null
          referrer?: string | null
          user_agent?: string | null
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_affiliate_clicks_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "platform_affiliates"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_affiliate_commissions: {
        Row: {
          affiliate_id: string
          created_at: string
          id: string
          libera_em: string
          paga_em: string | null
          payment_ref: string
          payout_id: string | null
          percent: number
          status: string
          tenant_id: string | null
          valor_base: number
          valor_comissao: number
        }
        ComputedFields: never
        Insert: {
          affiliate_id: string
          created_at?: string
          id?: string
          libera_em: string
          paga_em?: string | null
          payment_ref: string
          payout_id?: string | null
          percent: number
          status?: string
          tenant_id?: string | null
          valor_base: number
          valor_comissao: number
        }
        Update: {
          affiliate_id?: string
          created_at?: string
          id?: string
          libera_em?: string
          paga_em?: string | null
          payment_ref?: string
          payout_id?: string | null
          percent?: number
          status?: string
          tenant_id?: string | null
          valor_base?: number
          valor_comissao?: number
        }
        Relationships: [
          {
            foreignKeyName: "platform_affiliate_commissions_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "platform_affiliates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_affiliate_commissions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_affiliate_commissions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_affiliate_leads: {
        Row: {
          affiliate_id: string | null
          alert_sent_at: string | null
          client_alert_sent_at: string | null
          created_at: string
          email: string | null
          empresa: string | null
          google_error: string | null
          google_event_id: string | null
          id: string
          instagram: string | null
          link_sent_at: string | null
          meeting_at: string | null
          meeting_link: string | null
          meeting_type: string
          nome: string | null
          notas: string | null
          origem: string
          status: string
          status_updated_at: string
          tenant_id: string | null
          vende_live: boolean | null
          whatsapp: string | null
          whatsapp_key: string | null
        }
        ComputedFields: never
        Insert: {
          affiliate_id?: string | null
          alert_sent_at?: string | null
          client_alert_sent_at?: string | null
          created_at?: string
          email?: string | null
          empresa?: string | null
          google_error?: string | null
          google_event_id?: string | null
          id?: string
          instagram?: string | null
          link_sent_at?: string | null
          meeting_at?: string | null
          meeting_link?: string | null
          meeting_type?: string
          nome?: string | null
          notas?: string | null
          origem?: string
          status?: string
          status_updated_at?: string
          tenant_id?: string | null
          vende_live?: boolean | null
          whatsapp?: string | null
          whatsapp_key?: string | null
        }
        Update: {
          affiliate_id?: string | null
          alert_sent_at?: string | null
          client_alert_sent_at?: string | null
          created_at?: string
          email?: string | null
          empresa?: string | null
          google_error?: string | null
          google_event_id?: string | null
          id?: string
          instagram?: string | null
          link_sent_at?: string | null
          meeting_at?: string | null
          meeting_link?: string | null
          meeting_type?: string
          nome?: string | null
          notas?: string | null
          origem?: string
          status?: string
          status_updated_at?: string
          tenant_id?: string | null
          vende_live?: boolean | null
          whatsapp?: string | null
          whatsapp_key?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_affiliate_leads_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "platform_affiliates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_affiliate_leads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_affiliate_leads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_affiliate_payouts: {
        Row: {
          affiliate_id: string
          comprovante_url: string | null
          created_by: string | null
          id: string
          paid_at: string
          pix_key: string | null
          valor: number
        }
        ComputedFields: never
        Insert: {
          affiliate_id: string
          comprovante_url?: string | null
          created_by?: string | null
          id?: string
          paid_at?: string
          pix_key?: string | null
          valor: number
        }
        Update: {
          affiliate_id?: string
          comprovante_url?: string | null
          created_by?: string | null
          id?: string
          paid_at?: string
          pix_key?: string | null
          valor?: number
        }
        Relationships: [
          {
            foreignKeyName: "platform_affiliate_payouts_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "platform_affiliates"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_affiliate_settings: {
        Row: {
          affiliate_whatsapp: string | null
          agenda: NonNullable<Json>
          attribution_days: number
          combo_price: number
          default_months: number | null
          default_percent: number
          fallback_payment_url: string | null
          hold_days: number
          id: number
          min_payout: number
          plan_price: number
          signup_pagarme_plan_id: string | null
          signup_pagarme_plan_ids: NonNullable<Json>
          signup_pagarme_plan_price: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          affiliate_whatsapp?: string | null
          agenda?: NonNullable<Json>
          attribution_days?: number
          combo_price?: number
          default_months?: number | null
          default_percent?: number
          fallback_payment_url?: string | null
          hold_days?: number
          id?: number
          min_payout?: number
          plan_price?: number
          signup_pagarme_plan_id?: string | null
          signup_pagarme_plan_ids?: NonNullable<Json>
          signup_pagarme_plan_price?: number | null
          updated_at?: string
        }
        Update: {
          affiliate_whatsapp?: string | null
          agenda?: NonNullable<Json>
          attribution_days?: number
          combo_price?: number
          default_months?: number | null
          default_percent?: number
          fallback_payment_url?: string | null
          hold_days?: number
          id?: number
          min_payout?: number
          plan_price?: number
          signup_pagarme_plan_id?: string | null
          signup_pagarme_plan_ids?: NonNullable<Json>
          signup_pagarme_plan_price?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      platform_affiliates: {
        Row: {
          codigo: string
          commission_months: number | null
          commission_percent: number
          created_at: string
          email: string
          id: string
          nome: string
          pix_key: string | null
          status: string
          telefone: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          codigo: string
          commission_months?: number | null
          commission_percent?: number
          created_at?: string
          email: string
          id?: string
          nome: string
          pix_key?: string | null
          status?: string
          telefone?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          codigo?: string
          commission_months?: number | null
          commission_percent?: number
          created_at?: string
          email?: string
          id?: string
          nome?: string
          pix_key?: string | null
          status?: string
          telefone?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      platform_pagarme_credits: {
        Row: {
          credited_at: string
          days: number
          ends_after: string | null
          ends_before: string | null
          payment_ref: string
          plan_key: string | null
          source: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          credited_at?: string
          days: number
          ends_after?: string | null
          ends_before?: string | null
          payment_ref: string
          plan_key?: string | null
          source?: string | null
          tenant_id: string
        }
        Update: {
          credited_at?: string
          days?: number
          ends_after?: string | null
          ends_before?: string | null
          payment_ref?: string
          plan_key?: string | null
          source?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_pagarme_credits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_pagarme_credits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_pagarme_customer_map: {
        Row: {
          created_at: string
          document: string | null
          email: string | null
          id: string
          matched_by: string | null
          pagarme_customer_id: string | null
          pagarme_subscription_id: string | null
          phone_key: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document?: string | null
          email?: string | null
          id?: string
          matched_by?: string | null
          pagarme_customer_id?: string | null
          pagarme_subscription_id?: string | null
          phone_key?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          document?: string | null
          email?: string | null
          id?: string
          matched_by?: string | null
          pagarme_customer_id?: string | null
          pagarme_subscription_id?: string | null
          phone_key?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_pagarme_customer_map_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_pagarme_customer_map_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_unmatched_payments: {
        Row: {
          amount: number
          created_at: string
          customer_document: string | null
          customer_email: string | null
          customer_name: string | null
          customer_phone: string | null
          id: string
          linked_at: string | null
          pagarme_customer_id: string | null
          pagarme_subscription_id: string | null
          paid_at: string | null
          payment_ref: string
          plan_key: string | null
          status: string
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          customer_document?: string | null
          customer_email?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          linked_at?: string | null
          pagarme_customer_id?: string | null
          pagarme_subscription_id?: string | null
          paid_at?: string | null
          payment_ref: string
          plan_key?: string | null
          status?: string
          tenant_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          customer_document?: string | null
          customer_email?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          linked_at?: string | null
          pagarme_customer_id?: string | null
          pagarme_subscription_id?: string | null
          paid_at?: string | null
          payment_ref?: string
          plan_key?: string | null
          status?: string
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_unmatched_payments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_unmatched_payments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      product_categories: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string
          slug: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          slug: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      product_promotions: {
        Row: {
          apply_live: boolean
          buy_qty: number | null
          category_id: string
          created_at: string
          discount_percent: number | null
          ends_at: string | null
          get_qty: number | null
          id: string
          is_active: boolean
          name: string
          promotion_type: string
          starts_at: string | null
          tenant_id: string
          tiers: Json | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          apply_live?: boolean
          buy_qty?: number | null
          category_id: string
          created_at?: string
          discount_percent?: number | null
          ends_at?: string | null
          get_qty?: number | null
          id?: string
          is_active?: boolean
          name: string
          promotion_type?: string
          starts_at?: string | null
          tenant_id: string
          tiers?: Json | null
          updated_at?: string
        }
        Update: {
          apply_live?: boolean
          buy_qty?: number | null
          category_id?: string
          created_at?: string
          discount_percent?: number | null
          ends_at?: string | null
          get_qty?: number | null
          id?: string
          is_active?: boolean
          name?: string
          promotion_type?: string
          starts_at?: string | null
          tenant_id?: string
          tiers?: Json | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_promotions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      product_waitlist: {
        Row: {
          created_at: string
          customer_id: number | null
          customer_instagram: string | null
          customer_name: string | null
          customer_phone: string
          id: number
          notes: string | null
          notified_at: string | null
          order_id: number | null
          product_id: number
          qty: number
          reserved_until: string | null
          source: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_id?: number | null
          customer_instagram?: string | null
          customer_name?: string | null
          customer_phone: string
          id?: number
          notes?: string | null
          notified_at?: string | null
          order_id?: number | null
          product_id: number
          qty?: number
          reserved_until?: string | null
          source?: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          customer_id?: number | null
          customer_instagram?: string | null
          customer_name?: string | null
          customer_phone?: string
          id?: number
          notes?: string | null
          notified_at?: string | null
          order_id?: number | null
          product_id?: number
          qty?: number
          reserved_until?: string | null
          source?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_waitlist_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_waitlist_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          bagy_product_id: number | null
          bagy_variation_id: number | null
          bling_product_id: number | null
          category_id: string | null
          code: string
          color: string | null
          created_at: string | null
          id: number
          image_url: string | null
          is_active: boolean
          is_live: boolean | null
          live_added_at: string | null
          live_extra_spins: number
          live_position: number | null
          live_qty_tier: boolean
          live_removed_at: string | null
          location: string | null
          location_synced_at: string | null
          name: string
          observation: string | null
          olist_product_id: number | null
          parent_product_id: number | null
          price: number
          promotional_price: number | null
          sale_type: string
          size: string | null
          sku_erp: string | null
          stock: number
          tenant_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          bagy_product_id?: number | null
          bagy_variation_id?: number | null
          bling_product_id?: number | null
          category_id?: string | null
          code: string
          color?: string | null
          created_at?: string | null
          id?: number
          image_url?: string | null
          is_active?: boolean
          is_live?: boolean | null
          live_added_at?: string | null
          live_extra_spins?: number
          live_position?: number | null
          live_qty_tier?: boolean
          live_removed_at?: string | null
          location?: string | null
          location_synced_at?: string | null
          name: string
          observation?: string | null
          olist_product_id?: number | null
          parent_product_id?: number | null
          price: number
          promotional_price?: number | null
          sale_type?: string
          size?: string | null
          sku_erp?: string | null
          stock?: number
          tenant_id: string
          updated_at?: string | null
        }
        Update: {
          bagy_product_id?: number | null
          bagy_variation_id?: number | null
          bling_product_id?: number | null
          category_id?: string | null
          code?: string
          color?: string | null
          created_at?: string | null
          id?: number
          image_url?: string | null
          is_active?: boolean
          is_live?: boolean | null
          live_added_at?: string | null
          live_extra_spins?: number
          live_position?: number | null
          live_qty_tier?: boolean
          live_removed_at?: string | null
          location?: string | null
          location_synced_at?: string | null
          name?: string
          observation?: string | null
          olist_product_id?: number | null
          parent_product_id?: number | null
          price?: number
          promotional_price?: number | null
          sale_type?: string
          size?: string | null
          sku_erp?: string | null
          stock?: number
          tenant_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_parent_product_id_fkey"
            columns: ["parent_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      products_code_backup_20261027: {
        Row: {
          id: number | null
          old_code: string | null
          old_sku_erp: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          id?: number | null
          old_code?: string | null
          old_sku_erp?: string | null
          tenant_id?: string | null
        }
        Update: {
          id?: number | null
          old_code?: string | null
          old_sku_erp?: string | null
          tenant_id?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          access_scope: string
          created_at: string | null
          email: string | null
          id: string
          role: Database["public"]["Enums"]["user_role"]
          tenant_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          access_scope?: string
          created_at?: string | null
          email?: string | null
          id: string
          role?: Database["public"]["Enums"]["user_role"]
          tenant_id?: string | null
          updated_at?: string | null
        }
        Update: {
          access_scope?: string
          created_at?: string | null
          email?: string | null
          id?: string
          role?: Database["public"]["Enums"]["user_role"]
          tenant_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      prospect_leads: {
        Row: {
          aprovado_em: string | null
          arquivado_em: string | null
          created_at: string
          enviado_em: string | null
          erro: string | null
          evidencia_live: string | null
          fonte: string | null
          handle: string | null
          id: string
          lote_data: string | null
          nome_loja: string | null
          segmento: string | null
          seguidores: string | null
          status: string
          updated_at: string
          whatsapp: string | null
        }
        ComputedFields: never
        Insert: {
          aprovado_em?: string | null
          arquivado_em?: string | null
          created_at?: string
          enviado_em?: string | null
          erro?: string | null
          evidencia_live?: string | null
          fonte?: string | null
          handle?: string | null
          id?: string
          lote_data?: string | null
          nome_loja?: string | null
          segmento?: string | null
          seguidores?: string | null
          status?: string
          updated_at?: string
          whatsapp?: string | null
        }
        Update: {
          aprovado_em?: string | null
          arquivado_em?: string | null
          created_at?: string
          enviado_em?: string | null
          erro?: string | null
          evidencia_live?: string | null
          fonte?: string | null
          handle?: string | null
          id?: string
          lote_data?: string | null
          nome_loja?: string | null
          segmento?: string | null
          seguidores?: string | null
          status?: string
          updated_at?: string
          whatsapp?: string | null
        }
        Relationships: []
      }
      provider_oauth_states: {
        Row: {
          code_verifier: string | null
          created_at: string
          expires_at: string
          provider: string
          state: string
          tenant_id: string
          used_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          code_verifier?: string | null
          created_at?: string
          expires_at: string
          provider: string
          state: string
          tenant_id: string
          used_at?: string | null
          user_id?: string | null
        }
        Update: {
          code_verifier?: string | null
          created_at?: string
          expires_at?: string
          provider?: string
          state?: string
          tenant_id?: string
          used_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_oauth_states_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_oauth_states_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_limits: {
        Row: {
          created_at: string
          ends_at: string
          id: string
          is_active: boolean
          max_qty: number
          name: string
          product_ids: number[]
          scope: string
          starts_at: string
          tenant_id: string
          total_qty: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ends_at: string
          id?: string
          is_active?: boolean
          max_qty: number
          name: string
          product_ids?: number[]
          scope?: string
          starts_at: string
          tenant_id: string
          total_qty?: number | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          ends_at?: string
          id?: string
          is_active?: boolean
          max_qty?: number
          name?: string
          product_ids?: number[]
          scope?: string
          starts_at?: string
          tenant_id?: string
          total_qty?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_limits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_limits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      push_campaigns: {
        Row: {
          audience: Database["public"]["Enums"]["push_campaign_audience"]
          body: string
          click_url: string | null
          created_at: string
          created_by: string | null
          id: number
          image_url: string | null
          tenant_id: string
          title: string
          total_clicked: number
          total_failed: number
          total_sent: number
          total_targets: number
        }
        ComputedFields: never
        Insert: {
          audience?: Database["public"]["Enums"]["push_campaign_audience"]
          body: string
          click_url?: string | null
          created_at?: string
          created_by?: string | null
          id?: number
          image_url?: string | null
          tenant_id: string
          title: string
          total_clicked?: number
          total_failed?: number
          total_sent?: number
          total_targets?: number
        }
        Update: {
          audience?: Database["public"]["Enums"]["push_campaign_audience"]
          body?: string
          click_url?: string | null
          created_at?: string
          created_by?: string | null
          id?: number
          image_url?: string | null
          tenant_id?: string
          title?: string
          total_clicked?: number
          total_failed?: number
          total_sent?: number
          total_targets?: number
        }
        Relationships: []
      }
      push_notifications_log: {
        Row: {
          body: string | null
          campaign_id: number | null
          channel: Database["public"]["Enums"]["push_channel"]
          clicked_at: string | null
          created_at: string
          customer_id: number | null
          error: string | null
          id: number
          status: string
          subscription_id: number | null
          template_type:
            | Database["public"]["Enums"]["push_template_type"]
            | null
          tenant_id: string
          title: string | null
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          campaign_id?: number | null
          channel?: Database["public"]["Enums"]["push_channel"]
          clicked_at?: string | null
          created_at?: string
          customer_id?: number | null
          error?: string | null
          id?: number
          status?: string
          subscription_id?: number | null
          template_type?:
            | Database["public"]["Enums"]["push_template_type"]
            | null
          tenant_id: string
          title?: string | null
        }
        Update: {
          body?: string | null
          campaign_id?: number | null
          channel?: Database["public"]["Enums"]["push_channel"]
          clicked_at?: string | null
          created_at?: string
          customer_id?: number | null
          error?: string | null
          id?: number
          status?: string
          subscription_id?: number | null
          template_type?:
            | Database["public"]["Enums"]["push_template_type"]
            | null
          tenant_id?: string
          title?: string | null
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          customer_id: number | null
          endpoint: string
          id: number
          instagram_handle: string | null
          is_active: boolean
          last_seen_at: string
          name: string | null
          p256dh: string
          phone: string | null
          tenant_id: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          customer_id?: number | null
          endpoint: string
          id?: number
          instagram_handle?: string | null
          is_active?: boolean
          last_seen_at?: string
          name?: string | null
          p256dh: string
          phone?: string | null
          tenant_id: string
          user_agent?: string | null
        }
        Update: {
          auth?: string
          created_at?: string
          customer_id?: number | null
          endpoint?: string
          id?: number
          instagram_handle?: string | null
          is_active?: boolean
          last_seen_at?: string
          name?: string | null
          p256dh?: string
          phone?: string | null
          tenant_id?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      push_templates: {
        Row: {
          body: string
          click_url: string | null
          created_at: string
          id: number
          image_url: string | null
          is_enabled: boolean
          tenant_id: string
          title: string
          type: Database["public"]["Enums"]["push_template_type"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body?: string
          click_url?: string | null
          created_at?: string
          id?: number
          image_url?: string | null
          is_enabled?: boolean
          tenant_id: string
          title?: string
          type: Database["public"]["Enums"]["push_template_type"]
          updated_at?: string
        }
        Update: {
          body?: string
          click_url?: string | null
          created_at?: string
          id?: number
          image_url?: string | null
          is_enabled?: boolean
          tenant_id?: string
          title?: string
          type?: Database["public"]["Enums"]["push_template_type"]
          updated_at?: string
        }
        Relationships: []
      }
      rate_limit_hits: {
        Row: {
          hits: number
          key: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          hits?: number
          key: string
          window_start?: string
        }
        Update: {
          hits?: number
          key?: string
          window_start?: string
        }
        Relationships: []
      }
      report_cache: {
        Row: {
          computed_at: string
          expires_at: string
          id: number
          params_hash: string
          payload: NonNullable<Json>
          report_key: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          computed_at?: string
          expires_at: string
          id?: number
          params_hash?: string
          payload: NonNullable<Json>
          report_key: string
          tenant_id: string
        }
        Update: {
          computed_at?: string
          expires_at?: string
          id?: number
          params_hash?: string
          payload?: NonNullable<Json>
          report_key?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_cache_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_cache_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_jobs: {
        Row: {
          created_at: string
          created_by: string | null
          finished_at: string | null
          id: string
          last_error: string | null
          name: string | null
          options: Json | null
          processed_messages: number
          started_at: string | null
          status: string
          tenant_id: string | null
          total_messages: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          finished_at?: string | null
          id?: string
          last_error?: string | null
          name?: string | null
          options?: Json | null
          processed_messages?: number
          started_at?: string | null
          status?: string
          tenant_id?: string | null
          total_messages?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          finished_at?: string | null
          id?: string
          last_error?: string | null
          name?: string | null
          options?: Json | null
          processed_messages?: number
          started_at?: string | null
          status?: string
          tenant_id?: string | null
          total_messages?: number
        }
        Relationships: []
      }
      scheduled_messages: {
        Row: {
          attempts: number
          created_at: string
          group_id: string | null
          id: string
          job_id: string | null
          last_error: string | null
          next_attempt_at: string | null
          payload: Json | null
          product_id: string | null
          scheduled_at: string
          sent_at: string | null
          status: string
          template_name: string | null
          tenant_id: string | null
          to_phone: string | null
          whatsapp_jid: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          group_id?: string | null
          id?: string
          job_id?: string | null
          last_error?: string | null
          next_attempt_at?: string | null
          payload?: Json | null
          product_id?: string | null
          scheduled_at: string
          sent_at?: string | null
          status?: string
          template_name?: string | null
          tenant_id?: string | null
          to_phone?: string | null
          whatsapp_jid?: string | null
        }
        Update: {
          attempts?: number
          created_at?: string
          group_id?: string | null
          id?: string
          job_id?: string | null
          last_error?: string | null
          next_attempt_at?: string | null
          payload?: Json | null
          product_id?: string | null
          scheduled_at?: string
          sent_at?: string | null
          status?: string
          template_name?: string | null
          tenant_id?: string | null
          to_phone?: string | null
          whatsapp_jid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_messages_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "scheduled_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      sendflow_history: {
        Row: {
          group_id: string
          id: string
          job_id: string | null
          product_id: number
          sent_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          group_id: string
          id?: string
          job_id?: string | null
          product_id: number
          sent_at?: string
          tenant_id: string
        }
        Update: {
          group_id?: string
          id?: string
          job_id?: string | null
          product_id?: number
          sent_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sendflow_history_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "sending_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sendflow_history_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sendflow_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sendflow_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      sendflow_tasks: {
        Row: {
          completed_at: string | null
          created_at: string
          error_message: string | null
          group_id: string
          group_name: string
          id: string
          job_id: string
          product_code: string
          product_id: number
          sequence: number
          started_at: string | null
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          group_id: string
          group_name?: string
          id?: string
          job_id: string
          product_code: string
          product_id: number
          sequence?: number
          started_at?: string | null
          status?: string
          tenant_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          group_id?: string
          group_name?: string
          id?: string
          job_id?: string
          product_code?: string
          product_id?: number
          sequence?: number
          started_at?: string | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sendflow_tasks_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "sending_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sendflow_tasks_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sendflow_tasks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sendflow_tasks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      sending_jobs: {
        Row: {
          completed_at: string | null
          created_at: string
          current_index: number
          error_message: string | null
          id: string
          job_data: NonNullable<Json>
          job_type: string
          paused_at: string | null
          processed_items: number
          scheduled_at: string | null
          started_at: string
          status: string
          tenant_id: string
          total_items: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          current_index?: number
          error_message?: string | null
          id?: string
          job_data?: NonNullable<Json>
          job_type: string
          paused_at?: string | null
          processed_items?: number
          scheduled_at?: string | null
          started_at?: string
          status?: string
          tenant_id: string
          total_items?: number
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          current_index?: number
          error_message?: string | null
          id?: string
          job_data?: NonNullable<Json>
          job_type?: string
          paused_at?: string | null
          processed_items?: number
          scheduled_at?: string | null
          started_at?: string
          status?: string
          tenant_id?: string
          total_items?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sending_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sending_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      shipping_integrations: {
        Row: {
          access_token: string
          account_id: number | null
          client_id: string | null
          client_secret: string | null
          company_id: number | null
          connected_via: string
          created_at: string | null
          enabled_services: string | null
          expires_at: string | null
          from_cep: string | null
          id: string
          is_active: boolean
          oauth_connected_at: string | null
          oauth_last_error: string | null
          oauth_last_refresh_at: string | null
          oauth_status: string | null
          provider: string
          refresh_token: string | null
          sandbox: boolean
          scope: string | null
          service_codes: Json | null
          tenant_id: string | null
          token_type: string | null
          updated_at: string | null
          webhook_id: number | null
          webhook_secret: string | null
        }
        ComputedFields: never
        Insert: {
          access_token: string
          account_id?: number | null
          client_id?: string | null
          client_secret?: string | null
          company_id?: number | null
          connected_via?: string
          created_at?: string | null
          enabled_services?: string | null
          expires_at?: string | null
          from_cep?: string | null
          id?: string
          is_active?: boolean
          oauth_connected_at?: string | null
          oauth_last_error?: string | null
          oauth_last_refresh_at?: string | null
          oauth_status?: string | null
          provider?: string
          refresh_token?: string | null
          sandbox?: boolean
          scope?: string | null
          service_codes?: Json | null
          tenant_id?: string | null
          token_type?: string | null
          updated_at?: string | null
          webhook_id?: number | null
          webhook_secret?: string | null
        }
        Update: {
          access_token?: string
          account_id?: number | null
          client_id?: string | null
          client_secret?: string | null
          company_id?: number | null
          connected_via?: string
          created_at?: string | null
          enabled_services?: string | null
          expires_at?: string | null
          from_cep?: string | null
          id?: string
          is_active?: boolean
          oauth_connected_at?: string | null
          oauth_last_error?: string | null
          oauth_last_refresh_at?: string | null
          oauth_status?: string | null
          provider?: string
          refresh_token?: string | null
          sandbox?: boolean
          scope?: string | null
          service_codes?: Json | null
          tenant_id?: string | null
          token_type?: string | null
          updated_at?: string | null
          webhook_id?: number | null
          webhook_secret?: string | null
        }
        Relationships: []
      }
      shipping_quote_cache: {
        Row: {
          cep_prefix: string
          created_at: string
          options: NonNullable<Json>
          provider: string
          tenant_id: string
          weight_key: string
        }
        ComputedFields: never
        Insert: {
          cep_prefix: string
          created_at?: string
          options: NonNullable<Json>
          provider: string
          tenant_id: string
          weight_key: string
        }
        Update: {
          cep_prefix?: string
          created_at?: string
          options?: NonNullable<Json>
          provider?: string
          tenant_id?: string
          weight_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipping_quote_cache_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipping_quote_cache_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      site_cupons: {
        Row: {
          ativo: boolean
          ciclos: number
          codigo: string
          criado_em: string
          percentual: number
        }
        ComputedFields: never
        Insert: {
          ativo?: boolean
          ciclos?: number
          codigo: string
          criado_em?: string
          percentual: number
        }
        Update: {
          ativo?: boolean
          ciclos?: number
          codigo?: string
          criado_em?: string
          percentual?: number
        }
        Relationships: []
      }
      site_leads: {
        Row: {
          consentimento_em: string
          created_at: string
          email: string
          id: string
          ip_hash: string | null
          ja_cliente: boolean
          landing_path: string | null
          nome: string
          oferta: string
          referrer: string | null
          status: string
          telefone: string
          user_agent: string | null
          utm_campaign: string | null
          utm_content: string | null
          utm_medium: string | null
          utm_source: string | null
          utm_term: string | null
        }
        ComputedFields: never
        Insert: {
          consentimento_em?: string
          created_at?: string
          email: string
          id?: string
          ip_hash?: string | null
          ja_cliente?: boolean
          landing_path?: string | null
          nome: string
          oferta?: string
          referrer?: string | null
          status?: string
          telefone: string
          user_agent?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
        }
        Update: {
          consentimento_em?: string
          created_at?: string
          email?: string
          id?: string
          ip_hash?: string | null
          ja_cliente?: boolean
          landing_path?: string | null
          nome?: string
          oferta?: string
          referrer?: string | null
          status?: string
          telefone?: string
          user_agent?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
        }
        Relationships: []
      }
      site_planos: {
        Row: {
          access_scope: string
          atualizado_em: string
          enable_live: boolean
          enable_loja_live: boolean
          enable_sendflow: boolean
          menu_flags: NonNullable<Json>
          nome: string
          plano: string
          preco: number
        }
        ComputedFields: never
        Insert: {
          access_scope?: string
          atualizado_em?: string
          enable_live: boolean
          enable_loja_live: boolean
          enable_sendflow: boolean
          menu_flags?: NonNullable<Json>
          nome: string
          plano: string
          preco: number
        }
        Update: {
          access_scope?: string
          atualizado_em?: string
          enable_live?: boolean
          enable_loja_live?: boolean
          enable_sendflow?: boolean
          menu_flags?: NonNullable<Json>
          nome?: string
          plano?: string
          preco?: number
        }
        Relationships: []
      }
      storage_file_references: {
        Row: {
          bucket_id: string
          created_at: string | null
          id: string
          product_id: number | null
          source_column: string
          source_table: string
          storage_name: string
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          bucket_id?: string
          created_at?: string | null
          id?: string
          product_id?: number | null
          source_column?: string
          source_table?: string
          storage_name: string
          tenant_id?: string | null
        }
        Update: {
          bucket_id?: string
          created_at?: string | null
          id?: string
          product_id?: number | null
          source_column?: string
          source_table?: string
          storage_name?: string
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "storage_file_references_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "storage_file_references_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_recurrences: {
        Row: {
          cancel_at: string | null
          canceled_at: string | null
          card_brand: string | null
          card_last4: string | null
          created_at: string
          current_period_end: string | null
          id: string
          interval_months: number
          last_charge_at: string | null
          last_charge_id: string | null
          last_charge_status: string | null
          metadata: Json | null
          pagarme_card_id: string | null
          pagarme_code: string | null
          pagarme_customer_id: string | null
          pagarme_subscription_id: string | null
          plan_id: string
          price: number
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancel_at?: string | null
          canceled_at?: string | null
          card_brand?: string | null
          card_last4?: string | null
          created_at?: string
          current_period_end?: string | null
          id?: string
          interval_months: number
          last_charge_at?: string | null
          last_charge_id?: string | null
          last_charge_status?: string | null
          metadata?: Json | null
          pagarme_card_id?: string | null
          pagarme_code?: string | null
          pagarme_customer_id?: string | null
          pagarme_subscription_id?: string | null
          plan_id: string
          price: number
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          cancel_at?: string | null
          canceled_at?: string | null
          card_brand?: string | null
          card_last4?: string | null
          created_at?: string
          current_period_end?: string | null
          id?: string
          interval_months?: number
          last_charge_at?: string | null
          last_charge_id?: string | null
          last_charge_status?: string | null
          metadata?: Json | null
          pagarme_card_id?: string | null
          pagarme_code?: string | null
          pagarme_customer_id?: string | null
          pagarme_subscription_id?: string | null
          plan_id?: string
          price?: number
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_recurrences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_recurrences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      support_conversations: {
        Row: {
          created_at: string | null
          customer_name: string | null
          customer_phone: string
          escalated_at: string | null
          escalated_to_phone: string | null
          escalation_summary: string | null
          failed_attempts: number | null
          id: string
          status: string | null
          tenant_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          customer_name?: string | null
          customer_phone: string
          escalated_at?: string | null
          escalated_to_phone?: string | null
          escalation_summary?: string | null
          failed_attempts?: number | null
          id?: string
          status?: string | null
          tenant_id: string
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          customer_name?: string | null
          customer_phone?: string
          escalated_at?: string | null
          escalated_to_phone?: string | null
          escalation_summary?: string | null
          failed_attempts?: number | null
          id?: string
          status?: string | null
          tenant_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_conversations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_conversations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      support_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string | null
          id: string
          role: string
        }
        ComputedFields: never
        Insert: {
          content: string
          conversation_id: string
          created_at?: string | null
          id?: string
          role: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string | null
          id?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "support_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      support_settings: {
        Row: {
          created_at: string | null
          escalation_message: string | null
          human_support_phone: string
          id: string
          is_active: boolean | null
          max_attempts_before_escalation: number | null
          tenant_id: string
          updated_at: string | null
          welcome_message: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          escalation_message?: string | null
          human_support_phone: string
          id?: string
          is_active?: boolean | null
          max_attempts_before_escalation?: number | null
          tenant_id: string
          updated_at?: string | null
          welcome_message?: string | null
        }
        Update: {
          created_at?: string | null
          escalation_message?: string | null
          human_support_phone?: string
          id?: string
          is_active?: boolean | null
          max_attempts_before_escalation?: number | null
          tenant_id?: string
          updated_at?: string | null
          welcome_message?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      system_alerts: {
        Row: {
          detail: NonNullable<Json>
          first_seen: string
          last_seen: string
          occurrences: number
          problem: string | null
          resolved_at: string | null
          rule_key: string
          severity: string
          title: string
          what_to_do: string | null
        }
        ComputedFields: never
        Insert: {
          detail?: NonNullable<Json>
          first_seen?: string
          last_seen?: string
          occurrences?: number
          problem?: string | null
          resolved_at?: string | null
          rule_key: string
          severity: string
          title: string
          what_to_do?: string | null
        }
        Update: {
          detail?: NonNullable<Json>
          first_seen?: string
          last_seen?: string
          occurrences?: number
          problem?: string | null
          resolved_at?: string | null
          rule_key?: string
          severity?: string
          title?: string
          what_to_do?: string | null
        }
        Relationships: []
      }
      tenant_credentials: {
        Row: {
          created_at: string
          email: string
          id: string
          is_active: boolean
          password_hash: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          is_active?: boolean
          password_hash: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          is_active?: boolean
          password_hash?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_credentials_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_credentials_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_onboarding_requests: {
        Row: {
          access_type: string
          address: string | null
          admin_email: string
          affiliate_id: string | null
          approval_sent_at: string | null
          approved_at: string | null
          cnpj: string | null
          company_email: string | null
          company_name: string
          contact_name: string | null
          contact_phone: string | null
          created_at: string
          created_by: string | null
          error_message: string | null
          expires_at: string
          id: string
          instagram: string | null
          logo_url: string | null
          notes: string | null
          password_suffix: string
          plan: string
          sells_bazar: boolean
          sells_live: boolean
          short_code: string
          slug: string
          status: string
          tenant_id: string | null
          trial_days: number
          updated_at: string
          welcome_sent_at: string | null
          whatsapp_provider: string
        }
        ComputedFields: never
        Insert: {
          access_type?: string
          address?: string | null
          admin_email: string
          affiliate_id?: string | null
          approval_sent_at?: string | null
          approved_at?: string | null
          cnpj?: string | null
          company_email?: string | null
          company_name: string
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string
          created_by?: string | null
          error_message?: string | null
          expires_at?: string
          id?: string
          instagram?: string | null
          logo_url?: string | null
          notes?: string | null
          password_suffix: string
          plan?: string
          sells_bazar?: boolean
          sells_live?: boolean
          short_code: string
          slug: string
          status?: string
          tenant_id?: string | null
          trial_days?: number
          updated_at?: string
          welcome_sent_at?: string | null
          whatsapp_provider?: string
        }
        Update: {
          access_type?: string
          address?: string | null
          admin_email?: string
          affiliate_id?: string | null
          approval_sent_at?: string | null
          approved_at?: string | null
          cnpj?: string | null
          company_email?: string | null
          company_name?: string
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string
          created_by?: string | null
          error_message?: string | null
          expires_at?: string
          id?: string
          instagram?: string | null
          logo_url?: string | null
          notes?: string | null
          password_suffix?: string
          plan?: string
          sells_bazar?: boolean
          sells_live?: boolean
          short_code?: string
          slug?: string
          status?: string
          tenant_id?: string | null
          trial_days?: number
          updated_at?: string
          welcome_sent_at?: string | null
          whatsapp_provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_onboarding_requests_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "platform_affiliates"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_shipping_defaults: {
        Row: {
          height_cm: number
          length_cm: number
          tenant_id: string
          updated_at: string
          weight_kg: number
          width_cm: number
        }
        ComputedFields: never
        Insert: {
          height_cm: number
          length_cm: number
          tenant_id: string
          updated_at?: string
          weight_kg: number
          width_cm: number
        }
        Update: {
          height_cm?: number
          length_cm?: number
          tenant_id?: string
          updated_at?: string
          weight_kg?: number
          width_cm?: number
        }
        Relationships: [
          {
            foreignKeyName: "tenant_shipping_defaults_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_shipping_defaults_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_shipping_prazo: {
        Row: {
          extra_delivery_days: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          extra_delivery_days?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          extra_delivery_days?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_shipping_prazo_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_shipping_prazo_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_users: {
        Row: {
          created_at: string | null
          id: string
          role: string | null
          tenant_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          role?: string | null
          tenant_id?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          role?: string | null
          tenant_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_users_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_users_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_welcome_jobs: {
        Row: {
          created_at: string
          error: string | null
          id: string
          message: string
          phone: string
          send_after: string
          sent_at: string | null
          status: string
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          id?: string
          message: string
          phone: string
          send_after: string
          sent_at?: string | null
          status?: string
          tenant_id?: string | null
        }
        Update: {
          created_at?: string
          error?: string | null
          id?: string
          message?: string
          phone?: string
          send_after?: string
          sent_at?: string | null
          status?: string
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_welcome_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_welcome_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          address: string | null
          admin_email: string | null
          admin_user_id: string | null
          affiliate_attributed_at: string | null
          affiliate_id: string | null
          auto_cancel_live_minutes: number | null
          auto_cancel_unpaid_enabled: boolean
          auto_cancel_unpaid_hours: number
          auto_cancel_unpaid_minutes: number | null
          billing_email: string | null
          billing_phone: string | null
          company_address: string | null
          company_cep: string | null
          company_city: string | null
          company_complement: string | null
          company_district: string | null
          company_document: string | null
          company_email: string | null
          company_name: string | null
          company_number: string | null
          company_phone: string | null
          company_state: string | null
          created_at: string
          email: string | null
          enable_afiliados: boolean
          enable_live: boolean
          enable_loja_live: boolean
          enable_sendflow: boolean
          enabled_integrations: Json | null
          id: string
          is_active: boolean
          is_blocked: boolean | null
          live_cart_minutes: number
          live_open_order: boolean
          live_reserve_mode: string
          live_shop_close_at: string | null
          live_shop_enabled: boolean
          logo_url: string | null
          max_orders: number | null
          max_products: number | null
          max_whatsapp_groups: number | null
          menu_flags: NonNullable<Json>
          monthly_fee: number | null
          name: string
          onboarding_meeting_at: string | null
          order_merge_days: number | null
          order_merge_enabled: boolean
          pay_on_pickup_available: boolean
          pay_on_pickup_enabled: boolean
          phone: string | null
          plan_type: string | null
          primary_color: string | null
          secondary_color: string | null
          shipping_box_height_cm: number | null
          shipping_box_length_cm: number | null
          shipping_box_width_cm: number | null
          signup_created_at: string | null
          signup_paid_at: string | null
          signup_payment_url: string | null
          signup_plan: string | null
          signup_status: string | null
          signup_token: string | null
          slug: string
          subdomain: string | null
          subscription_ends_at: string | null
          tenant_key: string | null
          trial_ends_at: string | null
          updated_at: string
          waitlist_enabled: boolean
          waitlist_reserve_minutes: number
          whatsapp_provider: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          admin_email?: string | null
          admin_user_id?: string | null
          affiliate_attributed_at?: string | null
          affiliate_id?: string | null
          auto_cancel_live_minutes?: number | null
          auto_cancel_unpaid_enabled?: boolean
          auto_cancel_unpaid_hours?: number
          auto_cancel_unpaid_minutes?: number | null
          billing_email?: string | null
          billing_phone?: string | null
          company_address?: string | null
          company_cep?: string | null
          company_city?: string | null
          company_complement?: string | null
          company_district?: string | null
          company_document?: string | null
          company_email?: string | null
          company_name?: string | null
          company_number?: string | null
          company_phone?: string | null
          company_state?: string | null
          created_at?: string
          email?: string | null
          enable_afiliados?: boolean
          enable_live?: boolean
          enable_loja_live?: boolean
          enable_sendflow?: boolean
          enabled_integrations?: Json | null
          id?: string
          is_active?: boolean
          is_blocked?: boolean | null
          live_cart_minutes?: number
          live_open_order?: boolean
          live_reserve_mode?: string
          live_shop_close_at?: string | null
          live_shop_enabled?: boolean
          logo_url?: string | null
          max_orders?: number | null
          max_products?: number | null
          max_whatsapp_groups?: number | null
          menu_flags?: NonNullable<Json>
          monthly_fee?: number | null
          name: string
          onboarding_meeting_at?: string | null
          order_merge_days?: number | null
          order_merge_enabled?: boolean
          pay_on_pickup_available?: boolean
          pay_on_pickup_enabled?: boolean
          phone?: string | null
          plan_type?: string | null
          primary_color?: string | null
          secondary_color?: string | null
          shipping_box_height_cm?: number | null
          shipping_box_length_cm?: number | null
          shipping_box_width_cm?: number | null
          signup_created_at?: string | null
          signup_paid_at?: string | null
          signup_payment_url?: string | null
          signup_plan?: string | null
          signup_status?: string | null
          signup_token?: string | null
          slug: string
          subdomain?: string | null
          subscription_ends_at?: string | null
          tenant_key?: string | null
          trial_ends_at?: string | null
          updated_at?: string
          waitlist_enabled?: boolean
          waitlist_reserve_minutes?: number
          whatsapp_provider?: string
        }
        Update: {
          address?: string | null
          admin_email?: string | null
          admin_user_id?: string | null
          affiliate_attributed_at?: string | null
          affiliate_id?: string | null
          auto_cancel_live_minutes?: number | null
          auto_cancel_unpaid_enabled?: boolean
          auto_cancel_unpaid_hours?: number
          auto_cancel_unpaid_minutes?: number | null
          billing_email?: string | null
          billing_phone?: string | null
          company_address?: string | null
          company_cep?: string | null
          company_city?: string | null
          company_complement?: string | null
          company_district?: string | null
          company_document?: string | null
          company_email?: string | null
          company_name?: string | null
          company_number?: string | null
          company_phone?: string | null
          company_state?: string | null
          created_at?: string
          email?: string | null
          enable_afiliados?: boolean
          enable_live?: boolean
          enable_loja_live?: boolean
          enable_sendflow?: boolean
          enabled_integrations?: Json | null
          id?: string
          is_active?: boolean
          is_blocked?: boolean | null
          live_cart_minutes?: number
          live_open_order?: boolean
          live_reserve_mode?: string
          live_shop_close_at?: string | null
          live_shop_enabled?: boolean
          logo_url?: string | null
          max_orders?: number | null
          max_products?: number | null
          max_whatsapp_groups?: number | null
          menu_flags?: NonNullable<Json>
          monthly_fee?: number | null
          name?: string
          onboarding_meeting_at?: string | null
          order_merge_days?: number | null
          order_merge_enabled?: boolean
          pay_on_pickup_available?: boolean
          pay_on_pickup_enabled?: boolean
          phone?: string | null
          plan_type?: string | null
          primary_color?: string | null
          secondary_color?: string | null
          shipping_box_height_cm?: number | null
          shipping_box_length_cm?: number | null
          shipping_box_width_cm?: number | null
          signup_created_at?: string | null
          signup_paid_at?: string | null
          signup_payment_url?: string | null
          signup_plan?: string | null
          signup_status?: string | null
          signup_token?: string | null
          slug?: string
          subdomain?: string | null
          subscription_ends_at?: string | null
          tenant_key?: string | null
          trial_ends_at?: string | null
          updated_at?: string
          waitlist_enabled?: boolean
          waitlist_reserve_minutes?: number
          whatsapp_provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenants_affiliate_id_fkey"
            columns: ["affiliate_id"]
            isOneToOne: false
            referencedRelation: "platform_affiliates"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_logs: {
        Row: {
          created_at: string | null
          error_message: string | null
          external_event_id: string | null
          id: string
          last_retry_at: string | null
          payload: Json | null
          response: string | null
          retry_count: number
          status_code: number
          tenant_id: string | null
          webhook_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          error_message?: string | null
          external_event_id?: string | null
          id?: string
          last_retry_at?: string | null
          payload?: Json | null
          response?: string | null
          retry_count?: number
          status_code: number
          tenant_id?: string | null
          webhook_type: string
        }
        Update: {
          created_at?: string | null
          error_message?: string | null
          external_event_id?: string | null
          id?: string
          last_retry_at?: string | null
          payload?: Json | null
          response?: string | null
          retry_count?: number
          status_code?: number
          tenant_id?: string | null
          webhook_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_logs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_logs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_logs_backups: {
        Row: {
          created_at: string
          cutoff_at: string | null
          deleted_rows: number | null
          drive_file_id: string | null
          drive_file_name: string | null
          drive_file_size_bytes: number | null
          drive_file_url: string | null
          dry_run: boolean | null
          duration_ms: number | null
          error_message: string | null
          id: number
          retention_days: number | null
          rows_exported: number | null
          success: boolean | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cutoff_at?: string | null
          deleted_rows?: number | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_file_size_bytes?: number | null
          drive_file_url?: string | null
          dry_run?: boolean | null
          duration_ms?: number | null
          error_message?: string | null
          id?: number
          retention_days?: number | null
          rows_exported?: number | null
          success?: boolean | null
        }
        Update: {
          created_at?: string
          cutoff_at?: string | null
          deleted_rows?: number | null
          drive_file_id?: string | null
          drive_file_name?: string | null
          drive_file_size_bytes?: number | null
          drive_file_url?: string | null
          dry_run?: boolean | null
          duration_ms?: number | null
          error_message?: string | null
          id?: number
          retention_days?: number | null
          rows_exported?: number | null
          success?: boolean | null
        }
        Relationships: []
      }
      whatsapp_active_sessions: {
        Row: {
          connected_at: string
          created_at: string | null
          id: string
          instance_name: string
          last_heartbeat: string
          metadata: Json | null
          phone_number: string
          server_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string
          created_at?: string | null
          id?: string
          instance_name: string
          last_heartbeat?: string
          metadata?: Json | null
          phone_number: string
          server_id: string
          status?: string
        }
        Update: {
          connected_at?: string
          created_at?: string | null
          id?: string
          instance_name?: string
          last_heartbeat?: string
          metadata?: Json | null
          phone_number?: string
          server_id?: string
          status?: string
        }
        Relationships: []
      }
      whatsapp_allowed_groups: {
        Row: {
          created_at: string
          group_name: string
          id: string
          is_active: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          group_name: string
          id?: string
          is_active?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          group_name?: string
          id?: string
          is_active?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_allowed_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_allowed_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_connection_logs: {
        Row: {
          created_at: string | null
          event_type: string
          id: string
          message: string | null
          metadata: Json | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          event_type: string
          id?: string
          message?: string | null
          metadata?: Json | null
          tenant_id: string
        }
        Update: {
          created_at?: string | null
          event_type?: string
          id?: string
          message?: string | null
          metadata?: Json | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_connection_logs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_connection_logs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_consent_state: {
        Row: {
          consent_expires_at: string | null
          consent_granted_at: string | null
          created_at: string | null
          customer_phone: string
          expires_at: string | null
          id: string
          last_message_at: string | null
          request_expires_at: string | null
          request_sent_at: string | null
          status: string
          tenant_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          consent_expires_at?: string | null
          consent_granted_at?: string | null
          created_at?: string | null
          customer_phone: string
          expires_at?: string | null
          id?: string
          last_message_at?: string | null
          request_expires_at?: string | null
          request_sent_at?: string | null
          status: string
          tenant_id: string
          updated_at?: string | null
        }
        Update: {
          consent_expires_at?: string | null
          consent_granted_at?: string | null
          created_at?: string | null
          customer_phone?: string
          expires_at?: string | null
          id?: string
          last_message_at?: string | null
          request_expires_at?: string | null
          request_sent_at?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      whatsapp_group_ownership: {
        Row: {
          created_at: string
          group_id: string
          group_name: string | null
          id: string
          instance_id: string | null
          owner_phone: string | null
          owner_source: string | null
          owner_tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          group_id: string
          group_name?: string | null
          id?: string
          instance_id?: string | null
          owner_phone?: string | null
          owner_source?: string | null
          owner_tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          group_id?: string
          group_name?: string | null
          id?: string
          instance_id?: string | null
          owner_phone?: string | null
          owner_source?: string | null
          owner_tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_group_ownership_owner_tenant_id_fkey"
            columns: ["owner_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_group_ownership_owner_tenant_id_fkey"
            columns: ["owner_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_messages: {
        Row: {
          amount: number | null
          batch_id: string | null
          created_at: string | null
          delivered_at: string | null
          delivery_status: string | null
          group_name: string | null
          id: number
          message: string
          order_id: number | null
          phone: string
          processed: boolean | null
          product_name: string | null
          read_at: string | null
          received_at: string | null
          sent_at: string | null
          tenant_id: string
          type: Database["public"]["Enums"]["whatsapp_message_type"]
          updated_at: string | null
          whatsapp_group_name: string | null
          zapi_message_id: string | null
          zapi_zaap_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          batch_id?: string | null
          created_at?: string | null
          delivered_at?: string | null
          delivery_status?: string | null
          group_name?: string | null
          id?: number
          message: string
          order_id?: number | null
          phone: string
          processed?: boolean | null
          product_name?: string | null
          read_at?: string | null
          received_at?: string | null
          sent_at?: string | null
          tenant_id: string
          type: Database["public"]["Enums"]["whatsapp_message_type"]
          updated_at?: string | null
          whatsapp_group_name?: string | null
          zapi_message_id?: string | null
          zapi_zaap_id?: string | null
        }
        Update: {
          amount?: number | null
          batch_id?: string | null
          created_at?: string | null
          delivered_at?: string | null
          delivery_status?: string | null
          group_name?: string | null
          id?: number
          message?: string
          order_id?: number | null
          phone?: string
          processed?: boolean | null
          product_name?: string | null
          read_at?: string | null
          received_at?: string | null
          sent_at?: string | null
          tenant_id?: string
          type?: Database["public"]["Enums"]["whatsapp_message_type"]
          updated_at?: string | null
          whatsapp_group_name?: string | null
          zapi_message_id?: string | null
          zapi_zaap_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_send_throttle: {
        Row: {
          next_slot_at: string
          template_type: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          next_slot_at?: string
          template_type: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          next_slot_at?: string
          template_type?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      whatsapp_session_conflicts: {
        Row: {
          conflict_type: string
          details: Json | null
          detected_at: string | null
          existing_session_id: string | null
          id: string
          instance_name: string
          new_session_server_id: string | null
          phone_number: string
        }
        ComputedFields: never
        Insert: {
          conflict_type: string
          details?: Json | null
          detected_at?: string | null
          existing_session_id?: string | null
          id?: string
          instance_name: string
          new_session_server_id?: string | null
          phone_number: string
        }
        Update: {
          conflict_type?: string
          details?: Json | null
          detected_at?: string | null
          existing_session_id?: string | null
          id?: string
          instance_name?: string
          new_session_server_id?: string | null
          phone_number?: string
        }
        Relationships: []
      }
      whatsapp_templates: {
        Row: {
          content: string
          created_at: string | null
          id: number
          is_active: boolean
          official_category: string
          official_components: Json | null
          official_language: string
          official_last_synced_at: string | null
          official_rejection_reason: string | null
          official_status: string
          official_template_name: string | null
          official_variables: Json | null
          tenant_id: string
          title: string | null
          type: Database["public"]["Enums"]["whatsapp_template_type"]
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string | null
          id?: number
          is_active?: boolean
          official_category?: string
          official_components?: Json | null
          official_language?: string
          official_last_synced_at?: string | null
          official_rejection_reason?: string | null
          official_status?: string
          official_template_name?: string | null
          official_variables?: Json | null
          tenant_id: string
          title?: string | null
          type: Database["public"]["Enums"]["whatsapp_template_type"]
          updated_at?: string | null
        }
        Update: {
          content?: string
          created_at?: string | null
          id?: number
          is_active?: boolean
          official_category?: string
          official_components?: Json | null
          official_language?: string
          official_last_synced_at?: string | null
          official_rejection_reason?: string | null
          official_status?: string
          official_template_name?: string | null
          official_variables?: Json | null
          tenant_id?: string
          title?: string | null
          type?: Database["public"]["Enums"]["whatsapp_template_type"]
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_templates_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_templates_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants_public"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_webhook_orphans: {
        Row: {
          id: number
          ids: string[] | null
          message_id: string | null
          phone: string | null
          raw_payload: Json | null
          received_at: string
          status: string | null
          zaap_id: string | null
        }
        ComputedFields: never
        Insert: {
          id?: number
          ids?: string[] | null
          message_id?: string | null
          phone?: string | null
          raw_payload?: Json | null
          received_at?: string
          status?: string | null
          zaap_id?: string | null
        }
        Update: {
          id?: number
          ids?: string[] | null
          message_id?: string | null
          phone?: string | null
          raw_payload?: Json | null
          received_at?: string
          status?: string | null
          zaap_id?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      fe_return_automation_stats: {
        Row: {
          automation_id: string | null
          invites_sent: number | null
          returned: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "fe_return_pending_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "fe_return_automations"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants_public: {
        Row: {
          company_address: string | null
          company_cep: string | null
          company_city: string | null
          company_complement: string | null
          company_district: string | null
          company_name: string | null
          company_number: string | null
          company_state: string | null
          enable_live: boolean | null
          enable_sendflow: boolean | null
          id: string | null
          is_active: boolean | null
          logo_url: string | null
          max_whatsapp_groups: number | null
          name: string | null
          pay_on_pickup_enabled: boolean | null
          primary_color: string | null
          secondary_color: string | null
          slug: string | null
        }
        ComputedFields: never
        Insert: {
          company_address?: string | null
          company_cep?: string | null
          company_city?: string | null
          company_complement?: string | null
          company_district?: string | null
          company_name?: string | null
          company_number?: string | null
          company_state?: string | null
          enable_live?: boolean | null
          enable_sendflow?: boolean | null
          id?: string | null
          is_active?: boolean | null
          logo_url?: string | null
          max_whatsapp_groups?: number | null
          name?: string | null
          pay_on_pickup_enabled?: never
          primary_color?: string | null
          secondary_color?: string | null
          slug?: string | null
        }
        Update: {
          company_address?: string | null
          company_cep?: string | null
          company_city?: string | null
          company_complement?: string | null
          company_district?: string | null
          company_name?: string | null
          company_number?: string | null
          company_state?: string | null
          enable_live?: boolean | null
          enable_sendflow?: boolean | null
          id?: string | null
          is_active?: boolean | null
          logo_url?: string | null
          max_whatsapp_groups?: number | null
          name?: string | null
          pay_on_pickup_enabled?: never
          primary_color?: string | null
          secondary_color?: string | null
          slug?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      acquire_message_advisory_lock: {
        Args: { p_message_id: string }
        Returns: boolean
      }
      adjust_product_stock: {
        Args: { p_product_id: number; p_quantity_delta: number }
        Returns: number
      }
      admin_global_report: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      admin_health_cron_failures: {
        Args: { p_since: string }
        Returns: {
          failures: number
          jobname: string
          last_error: string
        }[]
      }
      admin_whatsapp_activity_metrics: {
        Args: { p_from: string; p_to: string }
        Returns: {
          avg_gap_seconds: number
          avg_msgs_before_disconnect: number
          disconnect_count: number
          group_msg_count: number
          item_added_count: number
          item_added_per_minute: number
          last_gap_seconds: number
          last_msgs_before_disconnect: number
          msgs_per_hour: number
          msgs_per_minute: number
          order_cancelled_count: number
          out_of_stock_count: number
          payment_count: number
          received_private: number
          tenant_id: string
          tenant_name: string
          total_sent: number
        }[]
      }
      admin_whatsapp_activity_metrics_cached: {
        Args: { p_from: string; p_to: string; p_ttl_seconds?: number }
        Returns: Json
      }
      agenda_cfg: { Args: { k: string }; Returns: string }
      agenda_msg_cliente: {
        Args: {
          r: Omit<
            Database["public"]["Tables"]["agenda_reunioes"]["Row"],
            Database["public"]["Tables"]["agenda_reunioes"]["ComputedFields"]
          >
        }
        Returns: string
      }
      agenda_msg_confirmacao: {
        Args: {
          r: Omit<
            Database["public"]["Tables"]["agenda_reunioes"]["Row"],
            Database["public"]["Tables"]["agenda_reunioes"]["ComputedFields"]
          >
        }
        Returns: string
      }
      agenda_resumo_dia: { Args: { p_dia?: string }; Returns: string }
      agenda_site_dia: { Args: { p: string }; Returns: string }
      agenda_site_post: {
        Args: { p_phone: string; p_text: string }
        Returns: number
      }
      agenda_whats_rafael: { Args: { msg: string }; Returns: undefined }
      bytea_to_text: { Args: { data: string }; Returns: string }
      cached_report_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      cached_report_get: {
        Args: {
          p_params_hash?: string
          p_report_key: string
          p_tenant_id: string
        }
        Returns: Json
      }
      cached_report_set: {
        Args: {
          p_params_hash?: string
          p_payload: Json
          p_report_key: string
          p_tenant_id: string
          p_ttl_seconds?: number
        }
        Returns: undefined
      }
      cleanup_net_http_responses: {
        Args: { older_than: string }
        Returns: undefined
      }
      cleanup_stale_sessions: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      correios_rotulo: {
        Args: {
          _layout?: string
          _pre_postagem: string
          _recibo?: string
          _tenant_id: string
        }
        Returns: Json
      }
      count_cron_logs: { Args: { cutoff: string }; Returns: number }
      delete_cron_logs: {
        Args: { cutoff: string; max_runid: number; min_runid: number }
        Returns: number
      }
      enviar_lembretes_reuniao: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enviar_lembretes_site: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      erp_pending_qty: {
        Args: { p_erp: string; p_product_ids: number[]; p_tenant: string }
        Returns: {
          product_id: number
          qty: number
        }[]
      }
      erp_unlinked_count: {
        Args: { p_erp: string; p_tenant: string }
        Returns: number
      }
      expire_sale_bag: { Args: { p_bag_id: string }; Returns: Json }
      fe_attribute_join: { Args: { event_id: string }; Returns: undefined }
      fe_auto_message_inc: { Args: { p_id: string }; Returns: undefined }
      find_live_order: {
        Args: {
          p_event_date: string
          p_handles: string[]
          p_phone: string
          p_tenant_id: string
        }
        Returns: {
          cart_id: number
          customer_phone: string
          order_id: number
          source: string
        }[]
      }
      first_paid_order_by_phone: {
        Args: { p_phones: string[]; p_tenant_id: string }
        Returns: {
          customer_phone: string
          first_order_id: number
        }[]
      }
      get_active_shipping_provider: {
        Args: { tenant_uuid: string }
        Returns: {
          is_active: boolean
          provider: string
        }[]
      }
      get_admin_metrics: { Args: Record<PropertyKey, never>; Returns: Json }
      get_admin_metrics_cached: {
        Args: { p_ttl_seconds?: number }
        Returns: Json
      }
      get_cron_logs_for_export: {
        Args: { cutoff: string; lim: number; off: number }
        Returns: {
          command: string
          database: string
          end_time: string
          job_pid: number
          jobid: number
          return_message: string
          runid: number
          start_time: string
          status: string
          username: string
        }[]
      }
      get_current_tenant_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_health_snapshot: { Args: Record<PropertyKey, never>; Returns: Json }
      get_orders_by_phone_public: {
        Args: { p_customer_phone: string; p_tenant_slug: string }
        Returns: {
          cart_id: number
          coupon_code: string
          coupon_discount: number
          created_at: string
          customer_name: string
          customer_phone: string
          event_date: string
          event_type: string
          gift_name: string
          id: number
          is_cancelled: boolean
          is_paid: boolean
          payment_link: string
          tenant_id: string
          total_amount: number
        }[]
      }
      get_own_role: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["user_role"]
      }
      get_own_tenant_id: { Args: Record<PropertyKey, never>; Returns: string }
      get_paid_orders_for_merge: {
        Args: {
          p_customer_phone: string
          p_from_date?: string
          p_tenant_id: string
        }
        Returns: {
          created_at: string
          customer_phone: string
          id: number
          total_amount: number
        }[]
      }
      get_stuck_jobs: { Args: Record<PropertyKey, never>; Returns: Json }
      get_tenant_by_id: {
        Args: { tenant_id_param: string }
        Returns: {
          enable_live: boolean
          enable_loja_live: boolean
          enable_sendflow: boolean
          id: string
          is_active: boolean
          max_whatsapp_groups: number
          menu_flags: Json
          name: string
          slug: string
          subscription_ends_at: string
        }[]
      }
      get_tenant_by_slug: {
        Args: { slug_param: string }
        Returns: {
          enable_live: boolean
          enable_sendflow: boolean
          id: string
          is_active: boolean
          max_whatsapp_groups: number
          name: string
          slug: string
        }[]
      }
      get_tenant_order_merge_days: {
        Args: { p_tenant_id: string }
        Returns: number
      }
      get_user_tenant_id: { Args: Record<PropertyKey, never>; Returns: string }
      hook_password_verification_attempt: {
        Args: { event: Json }
        Returns: Json
      }
      http: {
        Args: { request: Database["public"]["CompositeTypes"]["http_request"] }
        Returns: Database["public"]["CompositeTypes"]["http_response"]
        SetofOptions: {
          from: "http_request"
          to: "http_response"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      http_delete:
        | {
            Args: { uri: string }
            Returns: Database["public"]["CompositeTypes"]["http_response"]
            SetofOptions: {
              from: "*"
              to: "http_response"
              isOneToOne: true
              isSetofReturn: false
            }
          }
        | {
            Args: { content: string; content_type: string; uri: string }
            Returns: Database["public"]["CompositeTypes"]["http_response"]
            SetofOptions: {
              from: "*"
              to: "http_response"
              isOneToOne: true
              isSetofReturn: false
            }
          }
      http_get:
        | {
            Args: { uri: string }
            Returns: Database["public"]["CompositeTypes"]["http_response"]
            SetofOptions: {
              from: "*"
              to: "http_response"
              isOneToOne: true
              isSetofReturn: false
            }
          }
        | {
            Args: { data: Json; uri: string }
            Returns: Database["public"]["CompositeTypes"]["http_response"]
            SetofOptions: {
              from: "*"
              to: "http_response"
              isOneToOne: true
              isSetofReturn: false
            }
          }
      http_head: {
        Args: { uri: string }
        Returns: Database["public"]["CompositeTypes"]["http_response"]
        SetofOptions: {
          from: "*"
          to: "http_response"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      http_header: {
        Args: { field: string; value: string }
        Returns: Database["public"]["CompositeTypes"]["http_header"]
        SetofOptions: {
          from: "*"
          to: "http_header"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      http_list_curlopt: {
        Args: Record<PropertyKey, never>
        Returns: {
          curlopt: string
          value: string
        }[]
      }
      http_patch: {
        Args: { content: string; content_type: string; uri: string }
        Returns: Database["public"]["CompositeTypes"]["http_response"]
        SetofOptions: {
          from: "*"
          to: "http_response"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      http_post:
        | {
            Args: { content: string; content_type: string; uri: string }
            Returns: Database["public"]["CompositeTypes"]["http_response"]
            SetofOptions: {
              from: "*"
              to: "http_response"
              isOneToOne: true
              isSetofReturn: false
            }
          }
        | {
            Args: { data: Json; uri: string }
            Returns: Database["public"]["CompositeTypes"]["http_response"]
            SetofOptions: {
              from: "*"
              to: "http_response"
              isOneToOne: true
              isSetofReturn: false
            }
          }
      http_put: {
        Args: { content: string; content_type: string; uri: string }
        Returns: Database["public"]["CompositeTypes"]["http_response"]
        SetofOptions: {
          from: "*"
          to: "http_response"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      http_reset_curlopt: { Args: Record<PropertyKey, never>; Returns: boolean }
      http_set_curlopt: {
        Args: { curlopt: string; value: string }
        Returns: boolean
      }
      integracoes_pausar_lojas_vencidas: {
        Args: { p_dias?: number; p_simular?: boolean }
        Returns: {
          integracoes: number
          loja: string
          tabela: string
        }[]
      }
      integracoes_retomar_loja: {
        Args: { p_forcar?: boolean; p_tenant_id: string }
        Returns: number
      }
      internal_key_check: {
        Args: { p_key: string; p_name: string }
        Returns: boolean
      }
      is_customer_blocked: {
        Args: { p_instagram: string; p_phone: string; p_tenant_id: string }
        Returns: boolean
      }
      is_product_recently_sent: {
        Args: {
          p_group_id: string
          p_hours?: number
          p_product_id: number
          p_tenant_id: string
        }
        Returns: boolean
      }
      is_super_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_tenant_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      item_added_claim: {
        Args: {
          p_body: Json
          p_cooldown_minutes: number
          p_item: Json
          p_phone_key: string
          p_tenant_id: string
        }
        Returns: string
      }
      item_added_flush_tick: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      item_added_release: {
        Args: { p_phone_key: string; p_tenant_id: string }
        Returns: undefined
      }
      link_instagram_orders: {
        Args: {
          p_instagram: string
          p_name: string
          p_phone: string
          p_tenant_id: string
        }
        Returns: number
      }
      list_active_tenants_basic: {
        Args: Record<PropertyKey, never>
        Returns: {
          enable_live: boolean
          enable_loja_live: boolean
          enable_sendflow: boolean
          id: string
          is_active: boolean
          max_whatsapp_groups: number
          menu_flags: Json
          name: string
          slug: string
        }[]
      }
      live_release_expired_reservations: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      live_roulette_draw: { Args: { p_order_id: number }; Returns: number }
      live_roulette_spins_for_order: {
        Args: { p_order_id: number }
        Returns: number
      }
      my_platform_affiliate_clients: {
        Args: Record<PropertyKey, never>
        Returns: {
          ativo: boolean
          attributed_at: string
          name: string
        }[]
      }
      my_platform_affiliate_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      normalize_bazar_phone: { Args: { phone: string }; Returns: string }
      normalize_phone_regional: { Args: { phone: string }; Returns: string }
      olist_cron_authorized: { Args: { p_secret: string }; Returns: boolean }
      olist_orders_tick: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      pagarme_cron_authorized: { Args: { p_secret: string }; Returns: boolean }
      phone_match_key: { Args: { p: string }; Returns: string }
      platform_affiliate_attach_tenant: {
        Args: {
          _affiliate_id: string
          _instagram?: string
          _phone?: string
          _tenant_id: string
        }
        Returns: boolean
      }
      platform_affiliate_cancel_commission: {
        Args: { _payment_ref: string }
        Returns: number
      }
      platform_affiliate_lookup_lead: {
        Args: { _instagram: string; _phone: string }
        Returns: {
          affiliate_id: string
          affiliate_nome: string
          lead_id: string
        }[]
      }
      platform_affiliate_match_lead: {
        Args: { _phone: string }
        Returns: string
      }
      platform_affiliate_ranking: {
        Args: Record<PropertyKey, never>
        Returns: {
          affiliate_id: string
          clientes: number
          clientes_ativos: number
          cliques: number
          comissao_total: number
          leads: number
          liberado: number
          mrr: number
        }[]
      }
      platform_affiliate_record_commission: {
        Args: {
          _amount: number
          _paid_at?: string
          _payment_ref: string
          _tenant_id: string
        }
        Returns: string
      }
      platform_affiliate_register_payout: {
        Args: { _affiliate_id: string; _comprovante_url?: string }
        Returns: Json
      }
      platform_affiliate_release_due: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      platform_lead_register: {
        Args: {
          _affiliate_id: string
          _empresa: string
          _instagram: string
          _nome: string
          _notas?: string
          _origem: string
          _vende_live: boolean
          _whatsapp: string
        }
        Returns: Json
      }
      platform_link_unmatched_payment: {
        Args: { _tenant_id: string; _unmatched_id: string }
        Returns: Json
      }
      platform_match_tenant_by_payer: {
        Args: { _document: string; _email: string; _phone: string }
        Returns: {
          matched_by: string
          tenant_id: string
        }[]
      }
      platform_norm_instagram: { Args: { _t: string }; Returns: string }
      platform_norm_whatsapp: { Args: { _t: string }; Returns: string }
      platform_pagarme_credit: {
        Args: {
          _days?: number
          _paid_at: string
          _payment_ref: string
          _plan_key?: string
          _source?: string
          _tenant_id: string
        }
        Returns: Json
      }
      platform_pagarme_payment: {
        Args: {
          _amount: number
          _customer_id: string
          _document: string
          _email: string
          _name: string
          _paid_at: string
          _payment_ref: string
          _phone: string
          _plan_key?: string
          _subscription_id: string
        }
        Returns: Json
      }
      platform_pagarme_resolve: {
        Args: {
          _customer_id: string
          _document: string
          _email: string
          _phone: string
          _subscription_id: string
        }
        Returns: {
          o_matched_by: string
          o_tenant_id: string
        }[]
      }
      platform_payment_attribute: {
        Args: {
          _amount: number
          _credit?: boolean
          _customer_id: string
          _matched_by: string
          _paid_at: string
          _payment_ref: string
          _plan_key?: string
          _subscription_id: string
          _tenant_id: string
        }
        Returns: Json
      }
      platform_signup_activate: {
        Args: { _tenant_id: string }
        Returns: boolean
      }
      platform_signup_expire: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      public_register_instagram: {
        Args: {
          p_instagram: string
          p_name?: string
          p_phone: string
          p_tenant_slug: string
        }
        Returns: Json
      }
      purchase_limit_check: {
        Args: {
          p_exclude_item_id?: number
          p_new_qty: number
          p_phone: string
          p_product_id: number
          p_tenant_id: string
        }
        Returns: Json
      }
      rate_limit_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      rate_limit_hit: {
        Args: { p_key: string; p_max: number; p_window_seconds: number }
        Returns: boolean
      }
      release_product_stock: {
        Args: { p_product_id: number; p_qty: number }
        Returns: number
      }
      request_client_ip: { Args: Record<PropertyKey, never>; Returns: string }
      reschedule_instagram_bags: {
        Args: { p_instagram: string; p_tenant_id: string }
        Returns: number
      }
      reserve_product_stock: {
        Args: { p_product_id: number; p_qty: number }
        Returns: number
      }
      reserve_send_slot: {
        Args: {
          p_min_gap_seconds?: number
          p_template_type: string
          p_tenant_id: string
        }
        Returns: string
      }
      restore_order_stock: {
        Args: { p_order_id: number }
        Returns: {
          items_restored: number
          restored: boolean
        }[]
      }
      set_live_position: {
        Args: { p_position: number; p_product_id: number }
        Returns: undefined
      }
      site_agenda_reservar: {
        Args: {
          p_duracao: number
          p_inicio: string
          p_intervalo: number
          p_limite_dia: number
          p_limite_semana: number
          p_reagendar?: boolean
          p_token: string
        }
        Returns: {
          agendado_em: string | null
          aviso_rafael_5m_em: string | null
          aviso_rafael_em: string | null
          canal_venda: string | null
          cancelado_em: string | null
          cliente_confirmacao_em: string | null
          cliente_confirmacao_req_id: number | null
          cliente_email: string | null
          cliente_envio_status: string | null
          cliente_minutos_antes: number
          cliente_nome: string
          cliente_req_id: number | null
          cliente_telefone: string
          confirmacao_30m_em: string | null
          confirmacao_enviada_em: string | null
          confirmacao_status: string | null
          consentimento_em: string | null
          consentimento_whatsapp: boolean
          created_at: string
          cta_posicao: string | null
          duracao_min: number
          fbc: string | null
          fbclid: string | null
          fbp: string | null
          ga_client_id: string | null
          gbraid: string | null
          gclid: string | null
          google_event_id: string | null
          id: string
          inicio: string | null
          instagram: string | null
          ip_hash: string | null
          jarvis_lead_id: string | null
          landing_path: string | null
          lembrete_1h_em: string | null
          lembrete_d1_em: string | null
          lembrete_enviado_em: string | null
          maior_caos: string | null
          meet_link: string | null
          objecao: string | null
          observacoes: string | null
          origem: string
          pedidos_semana: string | null
          quem_atende: string | null
          reagendamentos: number
          recuperacao_enviada_em: string | null
          referrer: string | null
          resultado: string | null
          retorno_combinado_em: string | null
          status: string
          titulo: string
          token_reagendar: string | null
          updated_at: string
          user_agent: string | null
          utm_campaign: string | null
          utm_content: string | null
          utm_medium: string | null
          utm_source: string | null
          utm_term: string | null
          wbraid: string | null
        }
        SetofOptions: {
          from: "*"
          to: "agenda_reunioes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sorteio_chave_cliente: { Args: { _phone: string }; Returns: string }
      sorteio_evento_acesso: { Args: { _tenant_id: string }; Returns: boolean }
      sorteio_evento_elegiveis_interno: {
        Args: {
          _event_date: string
          _event_type: string
          _excluir_sorteados: boolean
          _somente_pagos: boolean
          _tenant_id: string
        }
        Returns: {
          chave: string
          instagram: string
          name: string
          order_ids: number[]
          payment_status: string
          phone: string
          tiktok: string
        }[]
      }
      sorteio_evento_excluir: {
        Args: { _draw_id: string }
        Returns: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          event_date: string
          event_type: string
          excluir_sorteados: boolean
          id: string
          order_ids: number[]
          participants_count: number
          payment_status: string
          request_id: string
          somente_pagos: boolean
          tenant_id: string
          winner_instagram: string | null
          winner_key: string
          winner_name: string | null
          winner_phone: string | null
          winner_tiktok: string | null
        }
        SetofOptions: {
          from: "*"
          to: "event_raffle_draws"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sorteio_evento_lista: {
        Args: { _event_date: string; _tenant_id: string }
        Returns: {
          clientes: number
          clientes_pagos: number
          event_type: string
        }[]
      }
      sorteio_evento_participantes: {
        Args: {
          _event_date: string
          _event_type: string
          _excluir_sorteados: boolean
          _somente_pagos: boolean
          _tenant_id: string
        }
        Returns: {
          chave: string
          instagram: string
          name: string
          order_ids: number[]
          payment_status: string
          phone: string
          tiktok: string
        }[]
      }
      sorteio_evento_sortear: {
        Args: {
          _event_date: string
          _event_type: string
          _excluir_sorteados: boolean
          _request_id: string
          _somente_pagos: boolean
          _tenant_id: string
        }
        Returns: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          event_date: string
          event_type: string
          excluir_sorteados: boolean
          id: string
          order_ids: number[]
          participants_count: number
          payment_status: string
          request_id: string
          somente_pagos: boolean
          tenant_id: string
          winner_instagram: string | null
          winner_key: string
          winner_name: string | null
          winner_phone: string | null
          winner_tiktok: string | null
        }
        SetofOptions: {
          from: "*"
          to: "event_raffle_draws"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      tenant_has_access: { Args: { tenant_uuid: string }; Returns: boolean }
      text_to_bytea: { Args: { data: string }; Returns: string }
      track_announcement_view: {
        Args: {
          p_announcement_id: string
          p_seconds: number
          p_tenant_id: string
          p_tenant_name: string
        }
        Returns: undefined
      }
      urlencode:
        | { Args: { data: Json }; Returns: string }
        | {
            Args: { string: string }
            Returns: {
              error: true
            } & "Could not choose the best candidate function between: public.urlencode(string => bytea), public.urlencode(string => varchar). Try renaming the parameters or the function itself in the database so function overloading can be resolved"
          }
        | {
            Args: { string: string }
            Returns: {
              error: true
            } & "Could not choose the best candidate function between: public.urlencode(string => bytea), public.urlencode(string => varchar). Try renaming the parameters or the function itself in the database so function overloading can be resolved"
          }
    }
    Enums: {
      cart_status: "OPEN" | "CLOSED"
      push_campaign_audience: "all" | "paid" | "unpaid"
      push_channel: "push" | "whatsapp_fallback"
      push_template_type:
        | "cart_item_added"
        | "cart_item_removed"
        | "order_paid"
        | "tracking_code"
        | "waitlist"
        | "blocked_customer"
        | "instagram_signup"
      user_role: "super_admin" | "tenant_admin" | "staff" | "affiliate"
      whatsapp_message_type:
        | "incoming"
        | "outgoing"
        | "broadcast"
        | "system_log"
        | "bulk"
        | "mass"
        | "item_added"
        | "individual"
      whatsapp_template_type:
        | "BROADCAST"
        | "ITEM_ADDED"
        | "PRODUCT_CANCELED"
        | "PAID_ORDER"
        | "FINALIZAR"
        | "sendflow"
        | "MSG_MASSA"
        | "SENDFLOW"
        | "TRACKING"
        | "BLOCKED_CUSTOMER"
        | "DM_INSTAGRAM_CADASTRO"
        | "WAITLIST_AVAILABLE"
    }
    CompositeTypes: {
      http_header: {
        field: string | null
        value: string | null
      }
      http_request: {
        method: unknown
        uri: string | null
        headers: Database["public"]["CompositeTypes"]["http_header"][] | null
        content_type: string | null
        content: string | null
      }
      http_response: {
        status: number | null
        content_type: string | null
        headers: Database["public"]["CompositeTypes"]["http_header"][] | null
        content: string | null
      }
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      cart_status: ["OPEN", "CLOSED"],
      push_campaign_audience: ["all", "paid", "unpaid"],
      push_channel: ["push", "whatsapp_fallback"],
      push_template_type: [
        "cart_item_added",
        "cart_item_removed",
        "order_paid",
        "tracking_code",
        "waitlist",
        "blocked_customer",
        "instagram_signup",
      ],
      user_role: ["super_admin", "tenant_admin", "staff", "affiliate"],
      whatsapp_message_type: [
        "incoming",
        "outgoing",
        "broadcast",
        "system_log",
        "bulk",
        "mass",
        "item_added",
        "individual",
      ],
      whatsapp_template_type: [
        "BROADCAST",
        "ITEM_ADDED",
        "PRODUCT_CANCELED",
        "PAID_ORDER",
        "FINALIZAR",
        "sendflow",
        "MSG_MASSA",
        "SENDFLOW",
        "TRACKING",
        "BLOCKED_CUSTOMER",
        "DM_INSTAGRAM_CADASTRO",
        "WAITLIST_AVAILABLE",
      ],
    },
  },
} as const
