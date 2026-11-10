CREATE TABLE IF NOT EXISTS `Meeting_Notices` (
  `notice_id` INT NOT NULL AUTO_INCREMENT,
  `event_id` INT NOT NULL,
  `created_by` INT NOT NULL,
  `message` VARCHAR(500) NOT NULL,
  `status` ENUM('draft', 'sending', 'sent', 'partial', 'failed') NOT NULL DEFAULT 'draft',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `sent_at` DATETIME(6) DEFAULT NULL,
  PRIMARY KEY (`notice_id`),
  KEY `idx_meeting_notices_event` (`event_id`),
  KEY `idx_meeting_notices_creator` (`created_by`),
  CONSTRAINT `fk_meeting_notices_event`
    FOREIGN KEY (`event_id`) REFERENCES `Events` (`event_id`),
  CONSTRAINT `fk_meeting_notices_creator`
    FOREIGN KEY (`created_by`) REFERENCES `Users` (`user_id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `Meeting_Notice_Recipients` (
  `notice_id` INT NOT NULL,
  `farmers_id` INT NOT NULL,
  `delivery_status` ENUM('pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
  `provider_message_id` VARCHAR(64) DEFAULT NULL,
  `error_message` VARCHAR(255) DEFAULT NULL,
  `sent_at` DATETIME(6) DEFAULT NULL,
  PRIMARY KEY (`notice_id`, `farmers_id`),
  KEY `idx_notice_recipients_farmer` (`farmers_id`),
  CONSTRAINT `fk_notice_recipients_notice`
    FOREIGN KEY (`notice_id`) REFERENCES `Meeting_Notices` (`notice_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_notice_recipients_farmer`
    FOREIGN KEY (`farmers_id`) REFERENCES `Farmers` (`farmers_id`)
) ENGINE=InnoDB;
