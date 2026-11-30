-- Apply after 002_gallery.sql, before deploying the ticket service.
ALTER TABLE workshops ADD COLUMN max_group_size SMALLINT UNSIGNED NOT NULL DEFAULT 7,
    ADD CONSTRAINT workshops_positive_group CHECK (max_group_size > 0);

ALTER TABLE booking_requests
    ADD COLUMN contact_email VARCHAR(254) NULL,
    ADD COLUMN ticket_code CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN checked_in_at DATETIME NULL,
    ADD COLUMN checked_in_by BIGINT UNSIGNED NULL,
    ADD UNIQUE KEY booking_ticket_unique (ticket_code),
    ADD CONSTRAINT booking_checkin_admin_fk FOREIGN KEY (checked_in_by) REFERENCES admin_users(id);

-- Previously confirmed guests can still present their existing reference.
UPDATE booking_requests SET ticket_code = public_code WHERE status = 'confirmed';

ALTER TABLE email_outbox
    ADD COLUMN kind ENUM('admin_request', 'guest_ticket') NOT NULL DEFAULT 'admin_request',
    ADD UNIQUE KEY email_outbox_booking_kind (booking_request_id, kind),
    DROP INDEX email_outbox_booking_request_unique;
