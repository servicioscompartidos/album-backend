CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
CREATE TYPE "public"."contact_deactivation_kind" AS ENUM('manual', 'premio');--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "deactivation_kind" "contact_deactivation_kind";--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_deactivation_consistent" CHECK (("contacts"."status" = 'activo' AND "contacts"."deactivation_kind" IS NULL AND "contacts"."deactivation_reason" IS NULL AND "contacts"."deactivated_at" IS NULL)
                OR ("contacts"."status" = 'desactivado' AND "contacts"."deactivation_kind" IS NOT NULL AND "contacts"."deactivated_at" IS NOT NULL));