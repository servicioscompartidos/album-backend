CREATE TYPE "public"."album_change_type" AS ENUM('foto-nueva', 'foto-actualizada', 'foto-oculta', 'foto-visible', 'foto-eliminada');--> statement-breakpoint
CREATE TABLE "album_changes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"type" "album_change_type" NOT NULL,
	"photo_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "album_changes" ADD CONSTRAINT "album_changes_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "album_changes_event_id_idx" ON "album_changes" USING btree ("event_id","id");--> statement-breakpoint
CREATE INDEX "album_changes_created_at_idx" ON "album_changes" USING btree ("created_at");