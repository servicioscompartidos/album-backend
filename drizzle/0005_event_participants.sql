CREATE TYPE "public"."event_attendance" AS ENUM('invitado', 'presente');--> statement-breakpoint
CREATE TYPE "public"."event_participant_origin" AS ENUM('importacion', 'manual', 'qr');--> statement-breakpoint
CREATE TYPE "public"."event_presence_source" AS ENUM('admin', 'qr');--> statement-breakpoint
CREATE TABLE "event_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"ticket_number" integer NOT NULL,
	"attendance" "event_attendance" DEFAULT 'invitado' NOT NULL,
	"present_at" timestamp with time zone,
	"present_by" "event_presence_source",
	"excluded_at" timestamp with time zone,
	"excluded_reason" text,
	"added_via" "event_participant_origin" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_participants_event_contact_unique" UNIQUE("event_id","contact_id"),
	CONSTRAINT "event_participants_event_ticket_unique" UNIQUE("event_id","ticket_number"),
	CONSTRAINT "event_participants_presence_consistent" CHECK (("event_participants"."attendance" = 'invitado' AND "event_participants"."present_at" IS NULL AND "event_participants"."present_by" IS NULL)
                OR ("event_participants"."attendance" = 'presente' AND "event_participants"."present_at" IS NOT NULL AND "event_participants"."present_by" IS NOT NULL)),
	CONSTRAINT "event_participants_exclusion_consistent" CHECK (("event_participants"."excluded_at" IS NULL AND "event_participants"."excluded_reason" IS NULL)
                OR ("event_participants"."excluded_at" IS NOT NULL AND "event_participants"."excluded_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "last_ticket_number" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_participants_contact_id_idx" ON "event_participants" USING btree ("contact_id");
--> statement-breakpoint
ALTER TABLE "contacts" DROP CONSTRAINT "contacts_deactivation_consistent";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN "deactivation_kind";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN "deactivation_reason";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN "deactivated_at";--> statement-breakpoint
DROP TYPE "public"."contact_deactivation_kind";--> statement-breakpoint
DROP TYPE "public"."contact_status";