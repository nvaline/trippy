// GENERATED FILE — do not edit by hand.
//
// Regenerate with `npm run db:gen-types` after any migration that changes a
// table. Hand edits are lost on the next run, and a hand-maintained copy of the
// schema is the exact problem this file exists to remove (F-152).
//
// Last generated from: iyajwrexifaeqqnkepvy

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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      backup_runs: {
        Row: {
          dump_bytes: number
          id: string
          offsite: boolean
          ran_at: string
          toc_entries: number
          total_rows: number
        }
        Insert: {
          dump_bytes: number
          id?: string
          offsite?: boolean
          ran_at?: string
          toc_entries: number
          total_rows: number
        }
        Update: {
          dump_bytes?: number
          id?: string
          offsite?: boolean
          ran_at?: string
          toc_entries?: number
          total_rows?: number
        }
        Relationships: []
      }
      chat_message_reactions: {
        Row: {
          created_at: string
          emoji: string
          id: string
          message_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          emoji: string
          id?: string
          message_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          emoji?: string
          id?: string
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "chat_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_message_reactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          author_id: string | null
          body: string | null
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          experience_id: string
          id: string
          itinerary_item_deleted_at: string | null
          itinerary_item_deleted_by: string | null
          itinerary_item_id: string | null
          travel_plan_id: string | null
        }
        Insert: {
          author_id?: string | null
          body?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          experience_id: string
          id?: string
          itinerary_item_deleted_at?: string | null
          itinerary_item_deleted_by?: string | null
          itinerary_item_id?: string | null
          travel_plan_id?: string | null
        }
        Update: {
          author_id?: string | null
          body?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          experience_id?: string
          id?: string
          itinerary_item_deleted_at?: string | null
          itinerary_item_deleted_by?: string | null
          itinerary_item_id?: string | null
          travel_plan_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_itinerary_item_deleted_by_fkey"
            columns: ["itinerary_item_deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_reports: {
        Row: {
          created_at: string
          detail: string | null
          id: string
          kind: string
          message: string
          page: string | null
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string
          detail?: string | null
          id?: string
          kind: string
          message: string
          page?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          detail?: string | null
          id?: string
          kind?: string
          message?: string
          page?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_reports_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_requirements: {
        Row: {
          min_build: number
          platform: string
          updated_at: string
        }
        Insert: {
          min_build?: number
          platform: string
          updated_at?: string
        }
        Update: {
          min_build?: number
          platform?: string
          updated_at?: string
        }
        Relationships: []
      }
      comments: {
        Row: {
          author_id: string
          body: string | null
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          edited_at: string | null
          experience_id: string
          id: string
          media_id: string | null
        }
        Insert: {
          author_id: string
          body?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          edited_at?: string | null
          experience_id: string
          id?: string
          media_id?: string | null
        }
        Update: {
          author_id?: string
          body?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          edited_at?: string | null
          experience_id?: string
          id?: string
          media_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "comments_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "media"
            referencedColumns: ["id"]
          },
        ]
      }
      content_reports: {
        Row: {
          created_at: string
          experience_id: string
          id: string
          note: string | null
          reason: string
          reporter_id: string
          target_id: string
          target_kind: string
        }
        Insert: {
          created_at?: string
          experience_id: string
          id?: string
          note?: string | null
          reason: string
          reporter_id?: string
          target_id: string
          target_kind: string
        }
        Update: {
          created_at?: string
          experience_id?: string
          id?: string
          note?: string | null
          reason?: string
          reporter_id?: string
          target_id?: string
          target_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "content_reports_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      deleted_chat_messages: {
        Row: {
          author_id: string
          body: string
          deleted_at: string
          deleted_by: string
          experience_id: string | null
          id: string
          message_created_at: string
          message_id: string
        }
        Insert: {
          author_id: string
          body: string
          deleted_at?: string
          deleted_by: string
          experience_id?: string | null
          id?: string
          message_created_at: string
          message_id: string
        }
        Update: {
          author_id?: string
          body?: string
          deleted_at?: string
          deleted_by?: string
          experience_id?: string | null
          id?: string
          message_created_at?: string
          message_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "deleted_chat_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deleted_chat_messages_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      deleted_comments: {
        Row: {
          author_id: string
          body: string
          comment_created_at: string
          comment_id: string
          deleted_at: string
          deleted_by: string
          experience_id: string | null
          id: string
          media_id: string | null
        }
        Insert: {
          author_id: string
          body: string
          comment_created_at: string
          comment_id: string
          deleted_at?: string
          deleted_by: string
          experience_id?: string | null
          id?: string
          media_id?: string | null
        }
        Update: {
          author_id?: string
          body?: string
          comment_created_at?: string
          comment_id?: string
          deleted_at?: string
          deleted_by?: string
          experience_id?: string | null
          id?: string
          media_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deleted_comments_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deleted_comments_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_accounts: {
        Row: {
          created_at: string
          role: string
          user_id: string
        }
        Insert: {
          created_at?: string
          role: string
          user_id: string
        }
        Update: {
          created_at?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demo_accounts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      device_push_tokens: {
        Row: {
          created_at: string
          keys: Json | null
          platform: string
          token: string
          user_id: string
        }
        Insert: {
          created_at?: string
          keys?: Json | null
          platform: string
          token: string
          user_id: string
        }
        Update: {
          created_at?: string
          keys?: Json | null
          platform?: string
          token?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_push_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_splits: {
        Row: {
          expense_id: string
          id: string
          is_paid: boolean
          paid_at: string | null
          share_amount: number
          user_id: string
        }
        Insert: {
          expense_id: string
          id?: string
          is_paid?: boolean
          paid_at?: string | null
          share_amount: number
          user_id: string
        }
        Update: {
          expense_id?: string
          id?: string
          is_paid?: boolean
          paid_at?: string | null
          share_amount?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_splits_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_splits_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount: number
          category: string | null
          created_at: string
          description: string
          expense_date: string
          experience_id: string
          id: string
          paid_by: string
          receipt_url: string | null
          split_method: string
        }
        Insert: {
          amount: number
          category?: string | null
          created_at?: string
          description: string
          expense_date?: string
          experience_id: string
          id?: string
          paid_by: string
          receipt_url?: string | null
          split_method?: string
        }
        Update: {
          amount?: number
          category?: string | null
          created_at?: string
          description?: string
          expense_date?: string
          experience_id?: string
          id?: string
          paid_by?: string
          receipt_url?: string | null
          split_method?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_paid_by_fkey"
            columns: ["paid_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      experience_invites: {
        Row: {
          created_at: string
          created_by: string
          experience_id: string
          expires_at: string
          id: string
          token: string
        }
        Insert: {
          created_at?: string
          created_by: string
          experience_id: string
          expires_at?: string
          id?: string
          token?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          experience_id?: string
          expires_at?: string
          id?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "experience_invites_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "experience_invites_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
        ]
      }
      experience_member_invites: {
        Row: {
          created_at: string
          experience_id: string
          id: string
          invited_by: string
          invitee_id: string
        }
        Insert: {
          created_at?: string
          experience_id: string
          id?: string
          invited_by: string
          invitee_id: string
        }
        Update: {
          created_at?: string
          experience_id?: string
          id?: string
          invited_by?: string
          invitee_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "experience_member_invites_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "experience_member_invites_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "experience_member_invites_invitee_id_fkey"
            columns: ["invitee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      experience_member_removals: {
        Row: {
          experience_id: string
          removed_at: string
          removed_by: string
          user_id: string
        }
        Insert: {
          experience_id: string
          removed_at?: string
          removed_by: string
          user_id: string
        }
        Update: {
          experience_id?: string
          removed_at?: string
          removed_by?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "experience_member_removals_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "experience_member_removals_removed_by_fkey"
            columns: ["removed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "experience_member_removals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      experience_members: {
        Row: {
          experience_id: string
          id: string
          joined_at: string
          role: string
          user_id: string
        }
        Insert: {
          experience_id: string
          id?: string
          joined_at?: string
          role?: string
          user_id: string
        }
        Update: {
          experience_id?: string
          id?: string
          joined_at?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "experience_members_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "experience_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      experiences: {
        Row: {
          cover_media_id: string | null
          cover_photo_url: string | null
          created_at: string
          created_by: string
          description: string | null
          end_date: string | null
          id: string
          latitude: number | null
          location: string | null
          longitude: number | null
          name: string
          start_date: string | null
        }
        Insert: {
          cover_media_id?: string | null
          cover_photo_url?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          end_date?: string | null
          id?: string
          latitude?: number | null
          location?: string | null
          longitude?: number | null
          name: string
          start_date?: string | null
        }
        Update: {
          cover_media_id?: string | null
          cover_photo_url?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          end_date?: string | null
          id?: string
          latitude?: number | null
          location?: string | null
          longitude?: number | null
          name?: string
          start_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "experiences_cover_media_id_fkey"
            columns: ["cover_media_id"]
            isOneToOne: false
            referencedRelation: "media"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "experiences_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      friendships: {
        Row: {
          created_at: string
          id: string
          requested_by: string
          responded_at: string | null
          status: string
          user_id_1: string
          user_id_2: string
        }
        Insert: {
          created_at?: string
          id?: string
          requested_by: string
          responded_at?: string | null
          status?: string
          user_id_1: string
          user_id_2: string
        }
        Update: {
          created_at?: string
          id?: string
          requested_by?: string
          responded_at?: string | null
          status?: string
          user_id_1?: string
          user_id_2?: string
        }
        Relationships: [
          {
            foreignKeyName: "friendships_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_id_1_fkey"
            columns: ["user_id_1"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_id_2_fkey"
            columns: ["user_id_2"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      funnel_counters: {
        Row: {
          count: number
          day: string
          event: string
        }
        Insert: {
          count?: number
          day?: string
          event: string
        }
        Update: {
          count?: number
          day?: string
          event?: string
        }
        Relationships: []
      }
      idea_votes: {
        Row: {
          created_at: string
          id: string
          idea_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          idea_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          idea_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_votes_idea_id_fkey"
            columns: ["idea_id"]
            isOneToOne: false
            referencedRelation: "ideas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "idea_votes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ideas: {
        Row: {
          body: string
          created_at: string
          experience_id: string
          id: string
          suggested_by: string
        }
        Insert: {
          body: string
          created_at?: string
          experience_id: string
          id?: string
          suggested_by: string
        }
        Update: {
          body?: string
          created_at?: string
          experience_id?: string
          id?: string
          suggested_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "ideas_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ideas_suggested_by_fkey"
            columns: ["suggested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      itinerary_feed_tokens: {
        Row: {
          created_at: string
          experience_id: string
          token: string
          user_id: string
        }
        Insert: {
          created_at?: string
          experience_id: string
          token?: string
          user_id: string
        }
        Update: {
          created_at?: string
          experience_id?: string
          token?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "itinerary_feed_tokens_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "itinerary_feed_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      itinerary_item_attendees: {
        Row: {
          id: string
          invited_by: string
          itinerary_item_id: string
          joined_at: string
          status: string
          user_id: string
        }
        Insert: {
          id?: string
          invited_by: string
          itinerary_item_id: string
          joined_at?: string
          status?: string
          user_id: string
        }
        Update: {
          id?: string
          invited_by?: string
          itinerary_item_id?: string
          joined_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "itinerary_item_attendees_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "itinerary_item_attendees_itinerary_item_id_fkey"
            columns: ["itinerary_item_id"]
            isOneToOne: false
            referencedRelation: "itinerary_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "itinerary_item_attendees_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      itinerary_items: {
        Row: {
          created_at: string
          created_by: string
          end_time: string
          experience_id: string
          id: string
          is_private: boolean
          item_date: string
          source_idea_id: string | null
          start_time: string
          title: string
        }
        Insert: {
          created_at?: string
          created_by: string
          end_time: string
          experience_id: string
          id?: string
          is_private?: boolean
          item_date: string
          source_idea_id?: string | null
          start_time: string
          title: string
        }
        Update: {
          created_at?: string
          created_by?: string
          end_time?: string
          experience_id?: string
          id?: string
          is_private?: boolean
          item_date?: string
          source_idea_id?: string | null
          start_time?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "itinerary_items_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "itinerary_items_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "itinerary_items_source_idea_id_fkey"
            columns: ["source_idea_id"]
            isOneToOne: false
            referencedRelation: "ideas"
            referencedColumns: ["id"]
          },
        ]
      }
      media: {
        Row: {
          caption: string | null
          created_at: string
          experience_id: string
          height: number | null
          id: string
          media_type: string
          sort_at: string
          storage_path: string
          taken_at: string | null
          thumb_path: string | null
          uploaded_by: string
          width: number | null
        }
        Insert: {
          caption?: string | null
          created_at?: string
          experience_id: string
          height?: number | null
          id?: string
          media_type: string
          sort_at?: string
          storage_path: string
          taken_at?: string | null
          thumb_path?: string | null
          uploaded_by: string
          width?: number | null
        }
        Update: {
          caption?: string | null
          created_at?: string
          experience_id?: string
          height?: number | null
          id?: string
          media_type?: string
          sort_at?: string
          storage_path?: string
          taken_at?: string | null
          thumb_path?: string | null
          uploaded_by?: string
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          actor_id: string | null
          body: string
          created_at: string
          experience_id: string | null
          id: string
          read_at: string | null
          recipient_id: string
        }
        Insert: {
          actor_id?: string | null
          body: string
          created_at?: string
          experience_id?: string | null
          id?: string
          read_at?: string | null
          recipient_id: string
        }
        Update: {
          actor_id?: string | null
          body?: string
          created_at?: string
          experience_id?: string | null
          id?: string
          read_at?: string | null
          recipient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          cashapp_handle: string | null
          created_at: string
          display_name: string
          first_name: string
          id: string
          last_name: string
          paypal_handle: string | null
          theme_preference: string
          venmo_handle: string | null
          zelle_handle: string | null
        }
        Insert: {
          avatar_url?: string | null
          cashapp_handle?: string | null
          created_at?: string
          display_name: string
          first_name: string
          id: string
          last_name: string
          paypal_handle?: string | null
          theme_preference?: string
          venmo_handle?: string | null
          zelle_handle?: string | null
        }
        Update: {
          avatar_url?: string | null
          cashapp_handle?: string | null
          created_at?: string
          display_name?: string
          first_name?: string
          id?: string
          last_name?: string
          paypal_handle?: string | null
          theme_preference?: string
          venmo_handle?: string | null
          zelle_handle?: string | null
        }
        Relationships: []
      }
      push_send_runs: {
        Row: {
          delivered: number
          detail: string | null
          id: string
          notification_id: string | null
          outcome: string
          pruned: number
          ran_at: string
          tokens_attempted: number
        }
        Insert: {
          delivered?: number
          detail?: string | null
          id?: string
          notification_id?: string | null
          outcome: string
          pruned?: number
          ran_at?: string
          tokens_attempted?: number
        }
        Update: {
          delivered?: number
          detail?: string | null
          id?: string
          notification_id?: string | null
          outcome?: string
          pruned?: number
          ran_at?: string
          tokens_attempted?: number
        }
        Relationships: []
      }
      reactions: {
        Row: {
          created_at: string
          emoji: string
          id: string
          media_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          emoji: string
          id?: string
          media_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          emoji?: string
          id?: string
          media_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reactions_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "media"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      receipt_scans: {
        Row: {
          id: string
          scanned_at: string
          user_id: string
        }
        Insert: {
          id?: string
          scanned_at?: string
          user_id: string
        }
        Update: {
          id?: string
          scanned_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "receipt_scans_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shopping_items: {
        Row: {
          added_by: string
          assigned_to: string | null
          checked_at: string | null
          checked_by: string | null
          created_at: string
          id: string
          list_id: string
          name: string
          quantity: number | null
          unit: string | null
        }
        Insert: {
          added_by: string
          assigned_to?: string | null
          checked_at?: string | null
          checked_by?: string | null
          created_at?: string
          id?: string
          list_id: string
          name: string
          quantity?: number | null
          unit?: string | null
        }
        Update: {
          added_by?: string
          assigned_to?: string | null
          checked_at?: string | null
          checked_by?: string | null
          created_at?: string
          id?: string
          list_id?: string
          name?: string
          quantity?: number | null
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shopping_items_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shopping_items_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shopping_items_checked_by_fkey"
            columns: ["checked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shopping_items_list_id_fkey"
            columns: ["list_id"]
            isOneToOne: false
            referencedRelation: "shopping_lists"
            referencedColumns: ["id"]
          },
        ]
      }
      shopping_lists: {
        Row: {
          created_at: string
          created_by: string
          experience_id: string
          id: string
          is_private: boolean
          name: string
        }
        Insert: {
          created_at?: string
          created_by: string
          experience_id: string
          id?: string
          is_private?: boolean
          name: string
        }
        Update: {
          created_at?: string
          created_by?: string
          experience_id?: string
          id?: string
          is_private?: boolean
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "shopping_lists_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shopping_lists_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
        ]
      }
      storage_sweep_runs: {
        Row: {
          bucket: string
          candidates: number
          deleted: number
          id: string
          ran_at: string
          refused_reason: string | null
        }
        Insert: {
          bucket: string
          candidates: number
          deleted: number
          id?: string
          ran_at?: string
          refused_reason?: string | null
        }
        Update: {
          bucket?: string
          candidates?: number
          deleted?: number
          id?: string
          ran_at?: string
          refused_reason?: string | null
        }
        Relationships: []
      }
      travel_nudges: {
        Row: {
          created_at: string
          experience_id: string
          id: string
          nudged_by: string
          recipient_id: string
          travel_date: string
        }
        Insert: {
          created_at?: string
          experience_id: string
          id?: string
          nudged_by: string
          recipient_id: string
          travel_date: string
        }
        Update: {
          created_at?: string
          experience_id?: string
          id?: string
          nudged_by?: string
          recipient_id?: string
          travel_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "travel_nudges_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "travel_nudges_nudged_by_fkey"
            columns: ["nudged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "travel_nudges_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      travel_plans: {
        Row: {
          airline: string | null
          arrive_place: string | null
          created_at: string
          dest_code: string | null
          dest_time: string | null
          direction: string
          experience_id: string
          flight_number: string | null
          id: string
          kind: string
          origin_code: string | null
          origin_time: string | null
          seats_offered: number | null
          shared: boolean
          travel_date: string
          user_id: string
        }
        Insert: {
          airline?: string | null
          arrive_place?: string | null
          created_at?: string
          dest_code?: string | null
          dest_time?: string | null
          direction: string
          experience_id: string
          flight_number?: string | null
          id?: string
          kind: string
          origin_code?: string | null
          origin_time?: string | null
          seats_offered?: number | null
          shared?: boolean
          travel_date: string
          user_id: string
        }
        Update: {
          airline?: string | null
          arrive_place?: string | null
          created_at?: string
          dest_code?: string | null
          dest_time?: string | null
          direction?: string
          experience_id?: string
          flight_number?: string | null
          id?: string
          kind?: string
          origin_code?: string | null
          origin_time?: string | null
          seats_offered?: number | null
          shared?: boolean
          travel_date?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "travel_plans_experience_id_fkey"
            columns: ["experience_id"]
            isOneToOne: false
            referencedRelation: "experiences"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "travel_plans_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      travel_seat_claims: {
        Row: {
          created_at: string
          id: string
          plan_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          plan_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          plan_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "travel_seat_claims_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "travel_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "travel_seat_claims_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        Insert: {
          blocked_id: string
          blocker_id?: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_experience_invite: {
        Args: { p_invite_id: string }
        Returns: string
      }
      accept_friend_request: {
        Args: { p_friendship_id: string }
        Returns: undefined
      }
      bump_funnel_counter: { Args: { p_event: string }; Returns: undefined }
      can_access_list: {
        Args: { target_list_id: string; target_user_id: string }
        Returns: boolean
      }
      claim_travel_seat: { Args: { p_plan_id: string }; Returns: undefined }
      create_expense: {
        Args: {
          p_amount: number
          p_description: string
          p_expense_date: string
          p_experience_id: string
          p_shares: Json
          p_split_method: string
        }
        Returns: string
      }
      delete_chat_message: {
        Args: { p_message_id: string }
        Returns: undefined
      }
      delete_comment: { Args: { p_comment_id: string }; Returns: undefined }
      delete_my_account: { Args: never; Returns: undefined }
      display_name_from: { Args: { candidate: string }; Returns: string }
      experience_storage_bytes: {
        Args: { p_experience_id: string }
        Returns: number
      }
      experience_storage_report: {
        Args: never
        Returns: {
          bytes: number
          experience_id: string
          experience_name: string
          objects: number
        }[]
      }
      hours_since_last_backup: { Args: never; Returns: number }
      is_demo_user: { Args: { p_user_id?: string }; Returns: boolean }
      is_experience_admin: {
        Args: { target_experience_id: string }
        Returns: boolean
      }
      is_experience_member: {
        Args: { target_experience_id: string }
        Returns: boolean
      }
      is_idea_experience_member: {
        Args: { target_idea_id: string; target_user_id: string }
        Returns: boolean
      }
      is_itinerary_item_experience_member: {
        Args: { target_item_id: string; target_user_id: string }
        Returns: boolean
      }
      itinerary_feed_token: {
        Args: { p_experience_id: string }
        Returns: string
      }
      join_experience_by_token: { Args: { p_token: string }; Returns: string }
      list_my_experience_invites: {
        Args: never
        Returns: {
          created_at: string
          experience_id: string
          experience_name: string
          invite_id: string
          invited_by: string
          invited_by_name: string
        }[]
      }
      mark_split_paid: { Args: { p_split_id: string }; Returns: undefined }
      migration_gap: { Args: { p_versions: string[] }; Returns: Json }
      normalize_search_email: { Args: { email: string }; Returns: string }
      nudge_travel_plans: {
        Args: {
          p_experience_id: string
          p_recipient_id: string
          p_travel_date: string
        }
        Returns: undefined
      }
      orphaned_media_objects: {
        Args: { p_grace_hours: number }
        Returns: {
          name: string
        }[]
      }
      own_profile_names: {
        Args: never
        Returns: {
          first_name: string
          last_name: string
        }[]
      }
      payment_handles_for: {
        Args: { user_ids: string[] }
        Returns: {
          cashapp_handle: string
          id: string
          paypal_handle: string
          venmo_handle: string
          zelle_handle: string
        }[]
      }
      preview_experience_invite: {
        Args: { p_token: string }
        Returns: {
          experience_name: string
          inviter_name: string
          member_count: number
          status: string
        }[]
      }
      project_storage_bytes: {
        Args: never
        Returns: {
          bucket: string
          bytes: number
          objects: number
        }[]
      }
      recent_client_report_count: {
        Args: { p_hours?: number }
        Returns: number
      }
      record_demo_start: { Args: never; Returns: string }
      record_receipt_scan: { Args: { p_user_id: string }; Returns: string }
      register_push_token: {
        Args: { p_keys: Json; p_platform: string; p_token: string }
        Returns: undefined
      }
      release_travel_seat: { Args: { p_plan_id: string }; Returns: undefined }
      remove_experience_member: {
        Args: { p_experience_id: string; p_user_id: string }
        Returns: undefined
      }
      report_target_belongs_to: {
        Args: {
          p_experience_id: string
          p_target_id: string
          p_target_kind: string
        }
        Returns: boolean
      }
      rotate_itinerary_feed_token: {
        Args: { p_experience_id: string }
        Returns: string
      }
      search_users: {
        Args: { p_query: string }
        Returns: {
          avatar_url: string
          display_name: string
          id: string
        }[]
      }
      set_experience_coordinates: {
        Args: {
          p_experience_id: string
          p_latitude: number
          p_longitude: number
        }
        Returns: undefined
      }
      set_experience_cover: {
        Args: { p_experience_id: string; p_media_id: string }
        Returns: undefined
      }
      set_experience_member_role: {
        Args: { p_experience_id: string; p_role: string; p_user_id: string }
        Returns: undefined
      }
      set_shopping_item_checked: {
        Args: { p_checked: boolean; p_item_id: string }
        Returns: undefined
      }
      stalled_push_count: {
        Args: { p_grace_minutes?: number; p_hours?: number }
        Returns: number
      }
      transfer_experience_ownership: {
        Args: { p_experience_id: string; p_new_owner: string }
        Returns: undefined
      }
      update_experience: {
        Args: {
          p_end_date: string
          p_experience_id: string
          p_location: string
          p_start_date: string
        }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
