-- Audit finding L3: no length limit on any user-entered text, client or database.
--
-- Every text column was bare `text` and nothing in src/ set maxlength, so a
-- member could insert a multi-megabyte chat message that every other member's
-- client then downloads on every load and renders into a layout built for short
-- strings. Only exploitable against an experience you're already a member of,
-- which is why this is griefing rather than a vulnerability — but the client
-- side of it is a suggestion, as always here, so the bound belongs in the
-- database.
--
-- Limits are generous: they exist to stop abuse, not to police normal use. The
-- matching maxlength attributes on the inputs are the UX half, keeping a user
-- from typing past the limit and losing the overflow on submit.
--
-- NOT VALID skips the scan of existing rows, then VALIDATE checks them without
-- holding a write lock on the table. Overkill at this data volume, but it costs
-- nothing and is the right habit before these tables are large.

alter table chat_messages
  add constraint chat_messages_body_length check (char_length(body) <= 2000) not valid;
alter table chat_messages validate constraint chat_messages_body_length;

alter table comments
  add constraint comments_body_length check (char_length(body) <= 1000) not valid;
alter table comments validate constraint comments_body_length;

alter table ideas
  add constraint ideas_body_length check (char_length(body) <= 500) not valid;
alter table ideas validate constraint ideas_body_length;

alter table itinerary_items
  add constraint itinerary_items_title_length check (char_length(title) <= 120) not valid;
alter table itinerary_items validate constraint itinerary_items_title_length;

alter table experiences
  add constraint experiences_name_length check (char_length(name) <= 120) not valid;
alter table experiences validate constraint experiences_name_length;

alter table experiences
  add constraint experiences_location_length check (location is null or char_length(location) <= 200) not valid;
alter table experiences validate constraint experiences_location_length;

alter table experiences
  add constraint experiences_description_length check (description is null or char_length(description) <= 2000) not valid;
alter table experiences validate constraint experiences_description_length;

alter table profiles
  add constraint profiles_display_name_length check (char_length(display_name) <= 80) not valid;
alter table profiles validate constraint profiles_display_name_length;

-- Payment handles: short by nature, and long enough to matter because they're
-- rendered into deep links once MVP item 4 exists.
alter table profiles
  add constraint profiles_venmo_handle_length check (venmo_handle is null or char_length(venmo_handle) <= 64) not valid;
alter table profiles validate constraint profiles_venmo_handle_length;

alter table profiles
  add constraint profiles_cashapp_handle_length check (cashapp_handle is null or char_length(cashapp_handle) <= 64) not valid;
alter table profiles validate constraint profiles_cashapp_handle_length;

alter table profiles
  add constraint profiles_paypal_handle_length check (paypal_handle is null or char_length(paypal_handle) <= 64) not valid;
alter table profiles validate constraint profiles_paypal_handle_length;

alter table media
  add constraint media_caption_length check (caption is null or char_length(caption) <= 500) not valid;
alter table media validate constraint media_caption_length;

alter table documents
  add constraint documents_file_name_length check (char_length(file_name) <= 255) not valid;
alter table documents validate constraint documents_file_name_length;

alter table expenses
  add constraint expenses_description_length check (char_length(description) <= 200) not valid;
alter table expenses validate constraint expenses_description_length;
